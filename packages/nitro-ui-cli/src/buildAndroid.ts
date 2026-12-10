import { join, resolve } from 'node:path'
import { devServerPort } from 'nitro-ui-bundler/internal'
import { z } from 'zod'
import { readAppConfig } from './appConfig'
import { prepare } from './prepare'
import { run } from './run'

const abiSchema = z.enum(['arm64-v8a', 'x86_64'])
const artifactSchema = z.object({
  applicationId: z.string().min(1),
  elements: z.array(z.object({
    outputFile: z.string().min(1),
    filters: z.array(z.object({ type: z.string(), identifier: z.string() })),
  })),
})

export async function deviceOutput(command: string[], root: string): Promise<string> {
  const query = Bun.spawn(command, { cwd: root, stdout: 'pipe', stderr: 'inherit' })
  const response = new Response(query.stdout)
  const contents = await response.text()
  const status = await query.exited
  if (status !== 0) throw new Error(`${command[0]} exited with status ${status}.`)
  return contents.trim()
}

/** A built APK for the selected device ABI. */
export type AndroidApp = { apk: string; applicationId: string }

/** Finds adb on PATH. */
export function findAdb(): string {
  const adb = Bun.which('adb')
  if (adb === null) throw new Error('Add the Android SDK platform-tools directory to PATH so the CLI can run adb.')
  return adb
}

/**
 * Builds the app's APK, or with `build: false` only locates the last build.
 * With a device, it builds only that device's ABI unless `abi` is set.
 */
export async function buildAndroidApp(options: {
  root: string
  release: boolean
  device: string | undefined
  abi: string | undefined
  variant: string | undefined
  build: boolean
}): Promise<AndroidApp> {
  const { root, release, device, abi, variant, build } = options
  let selectedAbi = abi
  if (device !== undefined && selectedAbi === undefined) {
    selectedAbi = await deviceOutput([findAdb(), '-s', device, 'shell', 'getprop', 'ro.product.cpu.abi'], root)
  }
  if (selectedAbi !== undefined) abiSchema.parse(selectedAbi)
  if (build) await prepare(root, false)
  const config = await readAppConfig(root)
  const project = resolve(root, config.android.project)
  const defaultVariant = release ? config.android.releaseVariant : config.android.debugVariant
  const selectedVariant = variant ?? defaultVariant
  const variantSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/)
  variantSchema.parse(selectedVariant)
  const firstLetter = selectedVariant.charAt(0)
  const uppercase = firstLetter.toUpperCase()
  const remainder = selectedVariant.slice(1)
  const capitalized = uppercase + remainder
  const wrapper = join(project, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew')
  const command = [wrapper, `:${config.android.module}:record${capitalized}NitroUIApk`]
  if (selectedAbi !== undefined) command.push(`-PnitroUIAbis=${selectedAbi}`)
  if (build) await run(command, project)
  const metadataPath = join(root, '.nitro/android/apks', `${selectedVariant}.json`)
  const metadataFile = Bun.file(metadataPath)
  if (build === false && await metadataFile.exists() === false) throw new Error(`No ${selectedVariant} build yet. Build the app first.`)
  const contents: unknown = await metadataFile.json()
  const metadata = artifactSchema.parse(contents)
  const apks = metadata.elements.filter((element) => {
    return element.filters.every((filter) => filter.type === 'ABI' && filter.identifier === selectedAbi)
  })
  const [apk] = apks
  if (apk === undefined || apks.length !== 1) throw new Error('The variant must produce a universal APK or one APK matching the selected device ABI.')
  return { apk: apk.outputFile, applicationId: metadata.applicationId }
}

/** Returns the `package/activity` component that launches the app. */
export async function launcherActivity(adb: string, device: string, applicationId: string, root: string): Promise<string> {
  // No --query-flags: Android 9 and older reject it, and Android 10 and newer default it to 0.
  const launcher = await deviceOutput([adb, '-s', device, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-p', applicationId], root)
  const lines = launcher.split(/\r?\n/)
  const component = lines.at(-1)
  const componentSchema = z.string().regex(/^[A-Za-z0-9_.$]+\/[A-Za-z0-9_.$]+$/)
  const resolved = componentSchema.safeParse(component)
  if (resolved.success === false) throw new Error(`Android could not resolve a launcher Activity for ${applicationId}: ${launcher}`)
  return resolved.data
}

export async function buildAndroid(options: {
  root: string
  release: boolean
  device: string | undefined
  buildOnly: boolean
  launchOnly: boolean
  abi: string | undefined
  variant: string | undefined
}): Promise<void> {
  const { root, release, device, buildOnly, launchOnly, abi, variant } = options
  if (buildOnly === false && device === undefined) throw new Error('Specify --device <adb serial>, or use --build-only.')
  if (buildOnly && launchOnly) throw new Error('Use either --build-only or --launch-only.')
  const app = await buildAndroidApp({ root: root, release: release, device: device, abi: abi, variant: variant, build: launchOnly === false })
  if (launchOnly === false) console.log(`Built ${app.applicationId}: ${app.apk}`)
  if (buildOnly || device === undefined) return
  const adb = findAdb()
  if (launchOnly === false) await run([adb, '-s', device, 'install', '-r', app.apk], root)
  const component = await launcherActivity(adb, device, app.applicationId, root)
  const launch = [adb, '-s', device, 'shell', 'am', 'start', '-n', component]
  if (release === false) {
    // Debug builds load JavaScript from the dev server, which the app reaches at localhost through this forwarded port.
    await run([adb, '-s', device, 'reverse', `tcp:${devServerPort}`, `tcp:${devServerPort}`], root)
    // The dev launcher opens this server instead of showing its list.
    launch.push('--es', 'NitroUIDevServerURL', `http://localhost:${devServerPort}`)
  }
  await run(launch, root)
}
