import { app } from 'electron'
import { join } from 'node:path'

export interface ResourceRoot {
  foregroundScript: string
  pluginSourceDir: string
  coursemapSourceDir: string
  memoryEvolveSourceDir: string
  studyPluginSourceDir: string
  ocrScript: string
  pdfWorkerPath: string
}

export function resourceRoot(): ResourceRoot {
  if (app.isPackaged) {
    return {
      foregroundScript: join(process.resourcesPath, 'scripts', 'poll-fg.ps1'),
      pluginSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-course-notes'),
      coursemapSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-video-coursemap'),
      memoryEvolveSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-memory-evolve'),
      studyPluginSourceDir: join(process.resourcesPath, 'dsh-plugins', 'dsh-study-notes'),
      ocrScript: join(process.resourcesPath, 'scripts', 'ocr.ps1'),
      pdfWorkerPath: join(process.resourcesPath, 'dsh-plugins', 'dsh-study-notes', 'build', 'pdf.worker.mjs'),
    }
  }
  const appRoot = app.getAppPath()
  return {
    foregroundScript: join(appRoot, 'src', 'main', 'resources', 'poll-fg.ps1'),
    pluginSourceDir: join(appRoot, 'plugin', 'dsh-course-notes'),
    coursemapSourceDir: join(appRoot, 'plugin', 'dsh-video-coursemap'),
    memoryEvolveSourceDir: join(appRoot, 'plugin', 'dsh-memory-evolve'),
    studyPluginSourceDir: join(appRoot, 'plugin', 'dsh-study-notes'),
    ocrScript: join(appRoot, 'src', 'main', 'resources', 'ocr.ps1'),
    pdfWorkerPath: join(appRoot, 'plugin', 'dsh-study-notes', 'build', 'pdf.worker.mjs'),
  }
}

export function appIconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icon.ico') : join(app.getAppPath(), 'build', 'icon.ico')
}
