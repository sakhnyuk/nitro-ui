import { readFileSync } from 'node:fs'
import type { BundlerPluginFactory } from '../../../src/bundle'

// Turns a .md file into a module whose value depends on the platform, so the test sees whether NitroUI's plugins run on the output.
const markdownPlugin: BundlerPluginFactory = (context, options) => ({
  name: 'markdown-plugin',
  load(id) {
    if (!id.endsWith('.md')) return null
    const text = readFileSync(id, 'utf8').trim()
    const suffix = `${context.mode} ${JSON.stringify(options)} hot=${context.hot}`
    const code = [
      `import { Platform } from 'nitro-ui-core'`,
      `export default Platform.select({ ios: ${JSON.stringify(`ios ${text} ${suffix}`)}, android: ${JSON.stringify(`android ${text} ${suffix}`)} })`,
    ].join('\n')
    return { code: code, moduleType: 'js' }
  },
})

export default markdownPlugin
