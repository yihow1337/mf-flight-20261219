// SKYWARD: CANYON CORRIDOR — the hand-in program.
//
// Node 22, standard library only, no network. It copies this repository's game/ and screenshots/
// into the output directory and writes dossier.json there with the vendored make.fun library, which
// is the summary the judge reads. The grader runs it twice and compares the bytes, so this program
// does nothing that depends on the clock, the environment or the order a directory happens to list
// its entries in: cpSync walks a fixed tree and buildDossier reads it back in sorted order.
//
// Locally:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//   node serve.ts        # then open http://localhost:8080

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const repository = fileURLToPath(new URL('.', import.meta.url));
const outputDirectory = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/**
 * The scorer's own limits, restated so a run that would fail the gate fails here first, where the
 * message is readable: at most 4 screenshots of 256 KiB each, 993 files and 48 MiB under game/,
 * paths of at most 1,000 bytes, and 160 KiB of source text in the dossier.
 */
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

/** Total bytes and entry count of a directory tree, for the summary this program prints. */
function measureTree(root: string): { files: number; directories: number; bytes: number } {
  let files = 0;
  let directories = 0;
  let bytes = 0;
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        directories++;
        walk(path);
      } else if (entry.isFile()) {
        files++;
        bytes += lstatSync(path).size;
      }
    }
  };
  if (existsSync(root)) walk(root);
  return { files, directories, bytes };
}

/** Copy the static game and the screenshots into the output directory. */
function stageEntry(): void {
  mkdirSync(outputDirectory, { recursive: true });
  cpSync(join(repository, 'game'), join(outputDirectory, 'game'), { recursive: true });
  mkdirSync(join(outputDirectory, 'screenshots'), { recursive: true });
  if (existsSync(join(repository, 'screenshots'))) {
    cpSync(join(repository, 'screenshots'), join(outputDirectory, 'screenshots'), { recursive: true });
  }
}

/**
 * Write dossier.json. buildDossier stops at its first refusal, so when it refuses, print what is
 * on disk beside the limit it broke — that is enough to find the offending file in one look.
 */
function writeDossier(): boolean {
  try {
    writeFileSync(join(outputDirectory, 'dossier.json'), buildDossier(outputDirectory, caps));
    return true;
  } catch (error) {
    if (!(error instanceof DossierError)) throw error;
    const game = measureTree(join(outputDirectory, 'game'));
    const shotsDirectory = join(outputDirectory, 'screenshots');
    const shots = existsSync(shotsDirectory)
      ? readdirSync(shotsDirectory).filter((name) => !name.startsWith('.')).sort()
      : [];
    console.error(`main.ts: buildDossier refused this entry: ${error.message}`);
    console.error(`  game/: ${game.files} files, ${game.directories} directories, ${game.bytes} bytes`);
    console.error(`  screenshots/: ${shots.length} files${shots.length ? ` (${shots.join(', ')})` : ''}`);
    for (const name of shots) {
      console.error(`    ${name}: ${lstatSync(join(shotsDirectory, name)).size} bytes`);
    }
    return false;
  }
}

stageEntry();
if (!writeDossier()) {
  process.exitCode = 1;
} else {
  const game = measureTree(join(outputDirectory, 'game'));
  const dossierBytes = lstatSync(join(outputDirectory, 'dossier.json')).size;
  console.log(`SKYWARD: CANYON CORRIDOR handed in to ${outputDirectory}`);
  console.log(`  game/: ${game.files} files in ${game.directories} directories, ${game.bytes} bytes`);
  console.log(`  dossier.json: ${dossierBytes} bytes`);
}
