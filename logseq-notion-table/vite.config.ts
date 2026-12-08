import { execSync } from 'node:child_process'
import { defineConfig } from 'vitest/config'

function currentBranch(): string {
  try {
    const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] } as const
    return execSync('git branch --show-current', options).trim() || '(detached)'
  } catch {
    return '(unknown)' // not a git checkout
  }
}

// Printed on config load, so every Vite/Vitest script shows which branch it ran.
console.log(`[notion-table] branch: ${currentBranch()}`)

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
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
})
