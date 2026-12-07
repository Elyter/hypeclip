// Compile un package du workspace en ESM puis en CommonJS, sans dépendre d'un shell POSIX
// (pas de `rm -rf` ni de guillemets simples) : le script marche aussi sous Windows.
import { spawnSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import process from 'node:process'

const cwd = process.cwd()
const tsc = createRequire(join(cwd, 'package.json')).resolve('typescript/bin/tsc')

rmSync(join(cwd, 'dist'), { force: true, recursive: true })

for (const config of ['tsconfig.build.esm.json', 'tsconfig.build.cjs.json']) {
  const result = spawnSync(process.execPath, [tsc, '-p', config], { cwd, stdio: 'inherit' })

  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

// Le package est en "type": "module" : ce fichier dit à Node que dist/cjs est en CommonJS.
writeFileSync(join(cwd, 'dist/cjs/package.json'), '{"type":"commonjs"}\n')
