#!/usr/bin/env bun
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { readDeprecatedAddons } from './lib/deprecated-addons.ts';

interface AgentSkillEntry {
  name?: string;
  path?: string;
}

interface AddonPackage {
  name?: string;
  version?: string;
  description?: string;
  homepage?: string;
  keywords?: string[];
  main?: string;
  peerDependencies?: Record<string, string>;
  pi?: {
    extensions?: string[];
    skills?: string[];
    prompts?: string[];
    themes?: string[];
    image?: string;
    video?: string;
  };
  piclaw?: {
    type?: string;
    compatibleVersions?: string;
    tags?: string[];
    skills?: string[];
  };
  agents?: {
    skills?: AgentSkillEntry[];
  };
}

const CORE_PEER_DEPENDENCIES = [
  '@earendil-works/pi-ai',
  '@earendil-works/pi-coding-agent',
  '@earendil-works/pi-tui',
  '@sinclair/typebox',
  'typebox',
] as const;

type CorePeerDependency = (typeof CORE_PEER_DEPENDENCIES)[number];

// IMPORTANT: first-party piclaw-addons must install from public GitHub Pages
// tarball URLs. Do not emit npm/GitHub Packages install specs here — runtime
// install/remove must work without registry auth.
interface CatalogEntry {
  slug: string;
  name: string;
  version: string;
  type: string;
  description: string;
  path: string;
  homepage?: string;
  tags: string[];
  skills: string[];
  /** Core versions this add-on supports: piclaw.compatibleVersions from its package.json.
   * Piclaw Core uses it to decide compatibility; Core does not pin add-on versions. */
  compatibleVersions?: string;
  install: {
    kind: 'tarball';
    spec: string;     // https://rcarmo.github.io/piclaw-addons/packages/<name>-<version>.tgz
  };
  updatedAt?:    string;  // ISO date of last git commit touching this addon
  owner?: { login: string; url: string };
  contributors?: { login: string; url: string }[];
}

const repoRoot = resolve(import.meta.dir, '..');
const addonsDir = join(repoRoot, 'addons');
const rootPackagePath = join(repoRoot, 'package.json');
const catalogPath = join(repoRoot, 'catalog.json');
const extensionsDir = join(repoRoot, 'extensions');
const skillsDir = join(repoRoot, 'skills');
const writeMode = process.argv.includes('--write');
const checkMode = process.argv.includes('--check');


async function gitLastCommitDate(relPath: string): Promise<string | undefined> {
  try {
    const proc = Bun.spawn(['git', 'log', '-1', '--format=%cs', '--', relPath], {
      cwd: repoRoot, stdout: 'pipe', stderr: 'pipe',
    });
    const text = (await new Response(proc.stdout).text()).trim();
    await proc.exited;
    return text || undefined;
  } catch {
    return undefined;
  }
}


function stableStringify(value: unknown): string {
  return `${JSON.stringify(value, null, 2).replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))}\n`;
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

async function listAddonSlugs(): Promise<string[]> {
  const entries = await readdir(addonsDir, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

function dedupeSorted(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function listSourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'vendor' || entry.name.startsWith('.')) continue;
    if (/\.(?:test|spec|e2e)\.[cm]?[jt]sx?$/.test(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...await listSourceFiles(fullPath));
      continue;
    }
    if (/\.(ts|tsx|js|jsx|mts|cts)$/.test(entry.name)) out.push(fullPath);
  }
  return out;
}

async function validateCorePeerDependencies(addonRoot: string, slug: string, pkg: AddonPackage): Promise<void> {
  const files = await listSourceFiles(addonRoot);
  const imported = new Set<CorePeerDependency>();
  for (const file of files) {
    const content = await readFile(file, 'utf8');
    for (const dep of CORE_PEER_DEPENDENCIES) {
      const quotedDependency = `["']${escapeRegExp(dep)}["']`;
      const importPattern = new RegExp(`(?:from\\s+|import\\s*\\(\\s*|require\\s*\\(\\s*|import\\s+)${quotedDependency}`);
      if (importPattern.test(content)) imported.add(dep);
    }
  }
  for (const dep of imported) {
    if (pkg.peerDependencies?.[dep] !== '*') {
      throw new Error(`addons/${slug}/package.json: ${dep} must be declared in peerDependencies with "*"`);
    }
  }
}

async function buildMetadata() {
  const slugs = await listAddonSlugs();
  const catalogEntries: CatalogEntry[] = [];
  const extensionPaths: string[] = [];
  const skillRoots: string[] = [];
  const agentSkills: AgentSkillEntry[] = [];

  // Load existing catalog to preserve hand-managed fields (owner, contributors)
  let existingEntries: Map<string, Partial<CatalogEntry>> = new Map();
  if (existsSync(catalogPath)) {
    try {
      const existing = await readJson<{ addons: CatalogEntry[] }>(catalogPath);
      for (const e of existing.addons ?? []) existingEntries.set(e.slug, e);
    } catch { /* ignore */ }
  }

  const deprecated = readDeprecatedAddons(repoRoot);
  for (const slug of slugs) {
    const addonRoot = join(addonsDir, slug);
    const pkgPath = join(addonRoot, 'package.json');
    const pkg = await readJson<AddonPackage>(pkgPath);

    if (!pkg.name) throw new Error(`addons/${slug}/package.json: missing name`);
    if (!pkg.version) throw new Error(`addons/${slug}/package.json: missing version`);
    if (!pkg.description) throw new Error(`addons/${slug}/package.json: missing description`);
    if (!pkg.pi?.extensions?.length && !pkg.pi?.skills?.length) throw new Error(`addons/${slug}/package.json: missing pi.extensions or pi.skills — addon must declare at least one`);
    const kws = pkg.keywords || [];
    if (!kws.includes('pi-package') && !kws.includes('piclaw-addon')) {
      throw new Error(`addons/${slug}/package.json: keywords must include "pi-package" or "piclaw-addon"`);
    }

    await validateCorePeerDependencies(addonRoot, slug, pkg);
    // Retain deprecated package sources/artifacts for existing installations,
    // but do not offer them for new installs or aggregate auto-loading.
    if (slug in deprecated) continue;

    for (const ext of (pkg.pi?.extensions ?? [])) {
      const rel = join('addons', slug, ext).replaceAll('\\', '/');
      extensionPaths.push(rel);
      if (!existsSync(join(repoRoot, rel))) {
        throw new Error(`addons/${slug}/package.json: missing extension target ${rel}`);
      }
    }

    const declaredAgentSkills = pkg.agents?.skills || [];
    const addonSkillNames = declaredAgentSkills
      .map((entry) => entry?.name?.trim())
      .filter((name): name is string => Boolean(name));

    if (declaredAgentSkills.length) {
      skillRoots.push(`addons/${slug}/skills`);
      for (const entry of declaredAgentSkills) {
        if (!entry?.name || !entry?.path) {
          throw new Error(`addons/${slug}/package.json: every agents.skills entry needs name and path`);
        }
        const normalizedPath = entry.path.replace(/^\.\//, '');
        const relPath = `./addons/${slug}/${normalizedPath}`;
        agentSkills.push({ name: entry.name, path: relPath });
        if (!existsSync(join(repoRoot, relPath.replace(/^\.\//, '')))) {
          throw new Error(`addons/${slug}/package.json: missing skill path ${relPath}`);
        }
      }
    }

    const prev = existingEntries.get(slug) ?? {};
    // A merge or an unrelated source commit must not invalidate checked-in metadata.
    // Functional changes bump the add-on version; retain its first generated date.
    const updatedAt = prev.version === pkg.version && prev.updatedAt
      ? prev.updatedAt
      : await gitLastCommitDate(`addons/${slug}`);

    const declaredRange = pkg.piclaw?.compatibleVersions;
    if (declaredRange !== undefined && (typeof declaredRange !== 'string' || !declaredRange.trim())) {
      throw new Error(`addons/${slug}/package.json: piclaw.compatibleVersions must be a non-empty semver range`);
    }
    const compatibleVersions = declaredRange?.trim();

    catalogEntries.push({
      slug,
      name: pkg.name,
      version: pkg.version,
      type: pkg.piclaw?.type || 'extension',
      description: pkg.description,
      path: `addons/${slug}`,
      ...(typeof pkg.homepage === 'string' && pkg.homepage.trim() ? { homepage: pkg.homepage.trim() } : {}),
      tags: dedupeSorted(pkg.piclaw?.tags || []),
      skills: dedupeSorted(addonSkillNames),
      ...(compatibleVersions ? { compatibleVersions } : {}),
      install: {
        kind: 'tarball',
        spec: `https://rcarmo.github.io/piclaw-addons/packages/${pkg.name.replace('@rcarmo/', '')}-${pkg.version}.tgz`,
      },
      ...(updatedAt              ? { updatedAt }              : {}),
      ...(prev.owner             ? { owner:        prev.owner }        : {}),
      ...(prev.contributors      ? { contributors: prev.contributors } : {}),
    });
  }

  const rootPackage = await readJson<Record<string, unknown>>(rootPackagePath);
  const nextRootPackage = {
    ...rootPackage,
    keywords: dedupeSorted([...(Array.isArray(rootPackage.keywords) ? rootPackage.keywords as string[] : []), 'pi-package']),
    files: dedupeSorted(['addons', 'catalog.json', 'README.md', 'LICENSE']),
    pi: {
      ...(typeof rootPackage.pi === 'object' && rootPackage.pi ? rootPackage.pi as Record<string, unknown> : {}),
      extensions: extensionPaths,
      skills: dedupeSorted(skillRoots),
    },
    agents: {
      ...(typeof rootPackage.agents === 'object' && rootPackage.agents ? rootPackage.agents as Record<string, unknown> : {}),
      skills: agentSkills.sort((a, b) => `${a.name}:${a.path}`.localeCompare(`${b.name}:${b.path}`)),
    },
  };

  const nextCatalog = {
    version: 2,
    source: 'github:rcarmo/piclaw-addons',
    addons: catalogEntries,
  };

  return {
    nextRootPackage: stableStringify(nextRootPackage),
    nextCatalog: stableStringify(nextCatalog),
    generatedExtensionPaths: extensionPaths,
    generatedSkillRoots: skillRoots,
  };
}

async function maybeWrite(path: string, content: string): Promise<boolean> {
  const current = await readFile(path, 'utf8');
  if (current === content) return false;
  if (writeMode) await writeFile(path, content, 'utf8');
  return true;
}

async function main() {
  const { nextRootPackage, nextCatalog } = await buildMetadata();
  const changed: string[] = [];

  if (await maybeWrite(rootPackagePath, nextRootPackage)) changed.push(relative(repoRoot, rootPackagePath));
  if (await maybeWrite(catalogPath, nextCatalog)) changed.push(relative(repoRoot, catalogPath));

  if (writeMode) {
    if (existsSync(extensionsDir)) {
      await rm(extensionsDir, { recursive: true, force: true });
      changed.push('extensions/');
    }
    if (existsSync(skillsDir)) {
      await rm(skillsDir, { recursive: true, force: true });
      changed.push('skills/');
    }
  }

  if (changed.length) {
    console.log(changed.map((entry) => `updated ${entry}`).join('\n'));
    if (checkMode && !writeMode) process.exit(1);
    return;
  }

  console.log('metadata already in sync');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
