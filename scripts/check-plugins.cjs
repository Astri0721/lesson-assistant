const { join } = require('node:path')

module.exports = async function checkPlugins({ appOutDir }) {
  const { checkBundle } = await import('../src/main/plugin-files.mjs')
  checkBundle(join(appOutDir, 'resources', 'dsh-plugins'))
}
