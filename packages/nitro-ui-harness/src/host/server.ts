import { serve, type ServerWebSocket } from 'bun'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'rolldown'
import { appPlugins, inlinePlatform, nativeAssets, reactCompiler, SourceMaps, type BundlePlatform, type DevServerAssets, type PluginEntry } from 'nitro-ui-bundler/internal'
import { z } from 'zod'
import type { AppMessage, HostMessage } from '../protocol'
import type { TestFile } from './findTestFiles'

const errorSchema = z.object({ message: z.string(), stack: z.string() })
const appMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), platform: z.string() }),
  z.object({ type: z.literal('collected'), paths: z.array(z.array(z.string())) }),
  z.object({ type: z.literal('test-start'), path: z.array(z.string()), timeout: z.number() }),
  z.object({
    type: z.literal('test-result'),
    path: z.array(z.string()),
    status: z.enum(['passed', 'failed', 'skipped', 'todo']),
    duration: z.number(),
    errors: z.array(errorSchema),
  }),
  z.object({ type: z.literal('console'), level: z.enum(['log', 'info', 'debug', 'warn', 'error']), message: z.string() }),
  z.object({ type: z.literal('file-done'), errors: z.array(errorSchema) }),
]) satisfies z.ZodType<AppMessage>

/** What a connection produced next: a message, or why none came. */
export type NextMessage = AppMessage | { type: 'closed' } | { type: 'timeout' }

/** One app runtime connected to the harness. Each reload opens a new connection. */
export class HarnessConnection {
  private readonly messages: NextMessage[] = []
  private waiter: ((message: NextMessage) => void) | undefined
  private closed = false

  constructor(private readonly socket: ServerWebSocket<{ connection: HarnessConnection | undefined }>) {}

  send(message: HostMessage): void {
    if (this.closed) return
    const payload = JSON.stringify(message)
    this.socket.send(payload)
  }

  close(): void {
    this.socket.close()
  }

  /** Waits for the next message, the connection closing, or `timeout` milliseconds without either. */
  next(timeout: number): Promise<NextMessage> {
    const queued = this.messages.shift()
    if (queued !== undefined) return Promise.resolve(queued)
    if (this.closed) return Promise.resolve({ type: 'closed' })
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiter = undefined
        resolve({ type: 'timeout' })
      }, timeout)
      this.waiter = (message) => {
        clearTimeout(timer)
        this.waiter = undefined
        resolve(message)
      }
    })
  }

  receive(message: NextMessage): void {
    if (message.type === 'closed') this.closed = true
    const waiter = this.waiter
    if (waiter === undefined) this.messages.push(message)
    else waiter(message)
  }
}

export type HarnessServerOptions = {
  /** The project folder. Stack traces show paths relative to it. */
  root: string
  /** The app's entry file, which resolves packages for bundled assets. */
  entry: string
  platform: BundlePlatform
  files: TestFile[]
  /** Runs the React Compiler on the test files, as the app's own build does. */
  reactCompiler: boolean
  /** The app's bundler plugins from app.json, resolved from `root`. */
  plugins: PluginEntry[]
  /** Defaults to a free port. */
  port?: number
}

/** Serves the test bundle and accepts app connections. */
export interface HarnessServer {
  /** The address the app loads, such as `http://localhost:53122`. */
  url: string
  port: number
  /** Waits for the next app runtime to connect. Resolves `undefined` after `timeout` milliseconds. */
  nextConnection(timeout: number): Promise<HarnessConnection | undefined>
  /** Replaces bundle locations in a stack trace with source files and lines. */
  symbolicate(stack: string): Promise<string>
  stop(): Promise<void>
}

const sourceMapSchema = z.looseObject({ version: z.number(), sources: z.array(z.string()), mappings: z.string() })

const entryId = '\0nitro-ui-harness:entry'
const runnerPath = fileURLToPath(new URL('../runner.ts', import.meta.url))

function entryPlugin(files: TestFile[]): Plugin {
  const loaders = files.map((file) => `  ${JSON.stringify(file.id)}: () => import(${JSON.stringify(file.path)}),`)
  const code = `import { startHarness } from ${JSON.stringify(runnerPath)}\nstartHarness({\n${loaders.join('\n')}\n})\n`
  return {
    name: 'harness-entry',
    resolveId(source) {
      return source === entryId ? entryId : null
    },
    load(id) {
      return id === entryId ? code : null
    },
  }
}

async function bundleTests(options: HarnessServerOptions, sourceMaps: SourceMaps, assets: DevServerAssets) {
  const output = await build({
    input: entryId,
    plugins: [
      entryPlugin(options.files), appPlugins({ root: options.root, entries: options.plugins }, options.platform, 'development', false),
      inlinePlatform(options.platform), nativeAssets(options.entry, { devServer: assets }),
      ...(options.reactCompiler ? [reactCompiler({ development: true })] : []),
    ],
    platform: 'neutral',
    resolve: { conditionNames: ['nitro-ui'], mainFields: ['module', 'main'] },
    transform: {
      define: { __DEV__: 'true', 'process.env.NODE_ENV': '"development"' },
      jsx: { runtime: 'automatic', development: true },
    },
    onLog(level, log, handler) {
      // Rolldown would otherwise turn it into a missing global at runtime.
      handler(log.code === 'UNRESOLVED_IMPORT' ? 'error' : level, log)
    },
    write: false,
    output: {
      // Source map paths are relative to this file, so stack traces resolve against the project.
      file: join(options.root, 'app.js'),
      format: 'iife',
      sourcemap: 'hidden',
      // Hermes evaluates one script, so test files load through inlined dynamic imports.
      codeSplitting: false,
    },
  })
  const chunk = output.output[0]
  if (chunk.map == null) throw new Error('The test bundle has no source map.')
  const map = sourceMapSchema.parse(JSON.parse(chunk.map.toString()))
  return sourceMaps.add(chunk.code, JSON.stringify({ ...map, sourceRoot: options.root }))
}

/** Bundles the test files for one platform and starts serving them. */
export async function startHarnessServer(options: HarnessServerOptions): Promise<HarnessServer> {
  const sourceMaps = new SourceMaps(options.root)
  const assets: DevServerAssets = { images: new Map() }
  const code = await bundleTests(options, sourceMaps, assets)
  const pending: HarnessConnection[] = []
  let waiter: ((connection: HarnessConnection) => void) | undefined
  const noStore = { 'Cache-Control': 'no-store', 'Content-Type': 'application/javascript' }

  const server = serve<{ connection: HarnessConnection | undefined }>({
    port: options.port ?? 0,
    fetch(request, server) {
      const url = new URL(request.url)
      const platform = url.searchParams.get('platform')
      if (url.pathname === '/client.js') {
        // The app runs this before app.js. The test bundle installs everything itself.
        return new Response('// NitroUI Harness loads its runtime in app.js.\n', { headers: noStore })
      }
      if (url.pathname === '/app.js') {
        if (platform !== options.platform) return new Response(`This harness serves ${options.platform} tests.`, { status: 400 })
        return new Response(code, { headers: noStore })
      }
      if (url.pathname === '/harness') {
        if (server.upgrade(request, { data: { connection: undefined } })) return
        return new Response('WebSocket upgrade failed', { status: 400 })
      }
      if (url.pathname === '/symbolicate' && request.method === 'POST') {
        return request.text().then(async (body) => Response.json(await sourceMaps.symbolicate(body)))
      }
      if (url.pathname.startsWith('/assets/')) {
        const name = url.pathname.slice('/assets/'.length)
        const variant = assets.images.get(name)?.variants[0]
        if (variant === undefined) return new Response(`No image named ${name}`, { status: 404 })
        const image = assets.images.get(name)
        return new Response(variant.data, { headers: { 'Content-Type': image?.format === 'png' ? 'image/png' : 'image/jpeg' } })
      }
      return new Response('Not found', { status: 404 })
    },
    websocket: {
      idleTimeout: 0,
      open(socket) {
        const connection = new HarnessConnection(socket)
        socket.data.connection = connection
        if (waiter === undefined) pending.push(connection)
        else waiter(connection)
      },
      message(socket, data) {
        const connection = socket.data.connection
        if (connection === undefined || typeof data !== 'string') return
        const parsed = appMessageSchema.safeParse(JSON.parse(data))
        if (parsed.success) connection.receive(parsed.data)
        else console.error(`Ignored an unexpected message from the app: ${data}`)
      },
      close(socket) {
        socket.data.connection?.receive({ type: 'closed' })
      },
    },
  })
  const port = server.port
  if (port === undefined) throw new Error('The harness server has no port.')

  return {
    url: `http://localhost:${port}`,
    port: port,
    nextConnection(timeout) {
      const queued = pending.shift()
      if (queued !== undefined) return Promise.resolve(queued)
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          waiter = undefined
          resolve(undefined)
        }, timeout)
        waiter = (connection) => {
          clearTimeout(timer)
          waiter = undefined
          resolve(connection)
        }
      })
    },
    async symbolicate(stack) {
      const result = await sourceMaps.symbolicate(stack)
      return result.message
    },
    async stop() {
      await server.stop(true)
    },
  }
}
