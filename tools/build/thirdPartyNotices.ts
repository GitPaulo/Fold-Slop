/**
 * Build-time licence audit: collects every third-party package that actually ends up in the
 * bundle (from the module graph, not package.json), emits THIRD_PARTY_NOTICES.txt with each
 * licence and NOTICE text, and fails the build on a licence outside the allowlist.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import type { Plugin } from 'vite';

/** Permissive licences acceptable for a static, publicly hosted game. */
const ALLOWED = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'CC0-1.0',
  'OFL-1.1',
  'Zlib',
]);

interface PackageInfo {
  name: string;
  version: string;
  license: string;
  root: string;
}

function packageRoot(id: string): string | null {
  const clean = id.replace(/^\0/, '').split('?')[0]!;
  const marker = `${sep}node_modules${sep}`;
  const norm = clean.split('/').join(sep);
  const at = norm.lastIndexOf(marker);
  if (at < 0) return null;
  const rest = norm.slice(at + marker.length).split(sep);
  const parts = rest[0]?.startsWith('@') ? rest.slice(0, 2) : rest.slice(0, 1);
  return norm.slice(0, at + marker.length) + parts.join(sep);
}

function readPackage(root: string): PackageInfo | null {
  const file = join(root, 'package.json');
  if (!existsSync(file)) return null;
  const pkg = JSON.parse(readFileSync(file, 'utf8')) as {
    name?: string;
    version?: string;
    license?: string | { type?: string };
    licenses?: { type?: string }[];
  };
  if (!pkg.name) return null;
  const license =
    typeof pkg.license === 'string'
      ? pkg.license
      : (pkg.license?.type ?? pkg.licenses?.map((l) => l.type).join(' OR ') ?? 'UNKNOWN');
  return { name: pkg.name, version: pkg.version ?? '?', license, root };
}

/** Accept SPDX expressions where every OR-branch or all AND-terms are allowed. */
export function licenceAllowed(expr: string): boolean {
  const e = expr.replace(/[()]/g, ' ').trim();
  if (/\sOR\s/i.test(e)) return e.split(/\s+OR\s+/i).some((x) => licenceAllowed(x));
  return e.split(/\s+AND\s+/i).every((x) => ALLOWED.has(x.trim()));
}

function licenceTexts(root: string): string[] {
  const files = readdirSync(root).filter((f) => /^(licen[cs]e|notice|copying)(\..*)?$/i.test(f));
  return files.sort().map((f) => `--- ${f} ---\n${readFileSync(join(root, f), 'utf8').trim()}`);
}

export function thirdPartyNotices(): Plugin {
  return {
    name: 'fold-slop:third-party-notices',
    apply: 'build',
    generateBundle() {
      const roots = new Set<string>();
      for (const id of this.getModuleIds()) {
        const root = packageRoot(id);
        if (root) roots.add(root);
      }
      const pkgs = new Map<string, PackageInfo>();
      for (const root of roots) {
        // Nested package.json files (e.g. "type" shims) are not packages; walk up to the real one.
        let info = readPackage(root);
        let dir = root;
        while (!info && dir !== dirname(dir)) {
          dir = dirname(dir);
          info = readPackage(dir);
        }
        if (info) pkgs.set(`${info.name}@${info.version}`, info);
      }
      const list = [...pkgs.values()].sort((a, b) => a.name.localeCompare(b.name));
      const bad = list.filter((p) => !licenceAllowed(p.license));
      if (bad.length)
        this.error(
          `Licence audit failed: ${bad.map((p) => `${p.name}@${p.version} (${p.license})`).join(', ')}`,
        );
      const header = [
        'Fold Slop: third-party software notices',
        '',
        'This game bundles the following open-source packages. Their licence and notice texts',
        'are reproduced below as their licences require.',
        '',
        ...list.map((p) => `  ${p.name}@${p.version}  ${p.license}`),
        '',
      ];
      const body = list.map((p) =>
        [
          '='.repeat(78),
          `${p.name}@${p.version} (${p.license})`,
          '='.repeat(78),
          ...(licenceTexts(p.root).length
            ? licenceTexts(p.root)
            : [`Licensed under ${p.license}; no licence file was shipped with the package.`]),
          '',
        ].join('\n'),
      );
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD_PARTY_NOTICES.txt',
        source: [...header, ...body].join('\n'),
      });
    },
  };
}
