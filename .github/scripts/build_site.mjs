#!/usr/bin/env node
// Static site build for GitHub Pages.
// Copies www/ into _site/ and fills the service worker template
// (_site/sw.js) with the precache list and a content-derived version.
// No dependencies; Node >= 18, ESM.
//
// Usage (from the repository root): node .github/scripts/build_site.mjs
//
// `_site/` is generated output: never edit it by hand and never commit it.

import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_DIR_NAME = '_site';
const SOURCE_DIR_NAME = 'www';
const SW_FILE_NAME = 'sw.js';
const PRECACHE_MARKER = '/*__PRECACHE__*/';
const VERSION_MARKER = "'__VERSION__'";
const VERSION_LENGTH = 10;
const EXCLUDED_NAMES = new Set(['thumbs.db', 'desktop.ini']);
const EXCLUDED_SUFFIXES = ['.tmp', '.swp', '~'];

// Hidden files/folders (.DS_Store, .gitkeep, ...) and OS/editor temp files
// never reach the published site nor the precache list.
export function isExcludedName(name) {
  if (!name) return true;
  const lower = name.toLowerCase();
  if (name.startsWith('.')) return true;
  if (EXCLUDED_NAMES.has(lower)) return true;
  if (name.startsWith('~$')) return true;
  return EXCLUDED_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

function compareNames(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Relative POSIX paths of every servable file under `dir`, in stable order.
// Directories are walked in sorted order so the result never depends on the
// filesystem enumeration order.
export async function listFiles(dir, base = dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => compareNames(a.name, b.name));
  const files = [];
  for (const entry of entries) {
    if (isExcludedName(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listFiles(full, base));
    } else if (entry.isFile()) {
      files.push(path.relative(base, full).split(path.sep).join('/'));
    }
  }
  return files;
}

// The build output is always the direct `_site` folder under `root`; refuse
// anything else (filesystem root, symlink tricks, misconfigured constants).
export function resolveSiteDir(root) {
  const resolvedRoot = path.resolve(root);
  if (path.dirname(resolvedRoot) === resolvedRoot) {
    throw new Error(`Refusing to build in a filesystem root: ${resolvedRoot}`);
  }
  const outDir = path.resolve(resolvedRoot, SITE_DIR_NAME);
  if (path.dirname(outDir) !== resolvedRoot || path.basename(outDir) !== SITE_DIR_NAME) {
    throw new Error(`Refusing to build outside ${SITE_DIR_NAME} under the project root: ${outDir}`);
  }
  return outDir;
}

function toSystemPath(root, relative) {
  return path.join(root, ...relative.split('/'));
}

export async function buildSite({ root = process.cwd(), log = console.log } = {}) {
  const resolvedRoot = path.resolve(root);
  const sourceDir = path.join(resolvedRoot, SOURCE_DIR_NAME);
  const outDir = resolveSiteDir(resolvedRoot);

  // Validate the source before deleting anything, so a failed build never
  // wipes the previous output.
  const sourceInfo = await stat(sourceDir).catch(() => null);
  if (!sourceInfo || !sourceInfo.isDirectory()) {
    throw new Error(`Source folder not found: ${sourceDir}`);
  }

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const sourceFiles = await listFiles(sourceDir);
  for (const relative of sourceFiles) {
    const target = toSystemPath(outDir, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(toSystemPath(sourceDir, relative), target);
  }

  // Every published file except the service worker itself is precached while
  // installing the worker.
  const siteFiles = await listFiles(outDir);
  const precache = siteFiles
    .filter((relative) => relative !== SW_FILE_NAME)
    .map((relative) => `./${relative}`);

  // Version: short sha256 over (path, size, sha256) of every published file,
  // so any content change (or added/removed file) regenerates the version.
  const digest = createHash('sha256');
  let totalBytes = 0;
  for (const relative of siteFiles) {
    const content = await readFile(toSystemPath(outDir, relative));
    totalBytes += content.length;
    const fileHash = createHash('sha256').update(content).digest('hex');
    digest.update(`${relative}\0${content.length}\0${fileHash}\n`);
  }
  const version = digest.digest('hex').slice(0, VERSION_LENGTH);

  const swPath = toSystemPath(outDir, SW_FILE_NAME);
  const template = await readFile(swPath, 'utf8');
  if (!template.includes(PRECACHE_MARKER)) {
    throw new Error(`Service Worker template is missing the precache marker: ${swPath}`);
  }
  if (!template.includes(VERSION_MARKER)) {
    throw new Error(`Service Worker template is missing the version marker: ${swPath}`);
  }

  // The template already wraps the marker in brackets; fill the inner list.
  const precacheItems = precache.map((item) => JSON.stringify(item)).join(',');
  const generated = template
    .split(PRECACHE_MARKER).join(precacheItems)
    .split(VERSION_MARKER).join(`'${version}'`);

  if (generated.includes('__PRECACHE__') || generated.includes('__VERSION__')) {
    throw new Error('Service Worker still contains build markers after replacement.');
  }

  await writeFile(swPath, generated, 'utf8');
  totalBytes += Buffer.byteLength(generated, 'utf8') - Buffer.byteLength(template, 'utf8');

  const summary = {
    files: siteFiles.length,
    precache: precache.length,
    precacheFiles: precache,
    version,
    bytes: totalBytes,
    outDir,
  };
  if (typeof log === 'function') {
    log(`Build OK: ${summary.files} files (${summary.precache} precached), version ${version}, ${summary.bytes} bytes -> ${SITE_DIR_NAME}${path.sep}`);
  }
  return summary;
}

async function main() {
  try {
    await buildSite();
  } catch (err) {
    console.error(`[build_site] ${err && err.message ? err.message : err}`);
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const modulePath = fileURLToPath(import.meta.url);
const isMain = invokedPath !== '' && (process.platform === 'win32'
  ? invokedPath.toLowerCase() === modulePath.toLowerCase()
  : invokedPath === modulePath);

if (isMain) main();
