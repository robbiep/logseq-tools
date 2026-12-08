import { execSync } from 'node:child_process'
import path from 'node:path'
import { defineConfig } from 'vitest/config'
import type { QaBuildInfo } from './src/buildInfo'

function git(args: string): string {
  return execSync(`git ${args}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
}

function currentBranch(): string {
  try {
    return git('branch --show-current') || '(detached)'
  } catch {
    return '(unknown)' // not a git checkout
  }
}

// Printed on config load, so every Vite/Vitest script shows which branch it ran.
console.log(`[latm] branch: ${currentBranch()}`)

/** Branch/commit stamp shown in the Tasks Hub for `npm run build:qa`. */
function readQaBuildInfo(): QaBuildInfo {
  return {
    branch: currentBranch(),
    commit: git('rev-parse --short HEAD'),
    dirty: git('status --porcelain -- .') !== '',
    worktree: path.basename(git('rev-parse --show-toplevel')),
    builtAt: new Date().toISOString(),
  }
}

/**
 * QA builds made inside a linked git worktree write to the main checkout's
 * copy of this sub-project, which is the folder loaded into Logseq as the
 * unpacked plugin. Builds in the main checkout keep the local `dist/`.
 */
function resolveQaOutDir(): string {
  const commonGitDir = path.resolve(git('rev-parse --path-format=absolute --git-common-dir'))
  const mainRoot = path.dirname(commonGitDir)
  const subProjectPrefix = git('rev-parse --show-prefix')
  return path.join(mainRoot, subProjectPrefix, 'dist')
}

export default defineConfig(({ mode }) => {
  const isQa = mode === 'qa'
  return {
    base: './',
    define: {
      __LATM_QA_BUILD__: JSON.stringify(isQa ? readQaBuildInfo() : null),
    },
    build: {
      outDir: isQa ? resolveQaOutDir() : 'dist',
      emptyOutDir: true,
      sourcemap: false,
      // QA builds stay unminified so the dist JS can be inspected in Logseq devtools.
      minify: !isQa,
      rollupOptions: {
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash].[ext]',
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: false,
    },
  }
})
