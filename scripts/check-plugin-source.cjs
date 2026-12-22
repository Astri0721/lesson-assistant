const { join } = require('node:path')

module.exports = async function checkPluginSource({ packager }) {
  const { checkBundle } = await import('../src/main/plugin-files.mjs')
  checkBundle(join(packager.projectDir, 'plugin'))
}
