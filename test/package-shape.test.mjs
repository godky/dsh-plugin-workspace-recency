import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const pkgDir = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const patchText = readFileSync(join(pkgDir, 'cordis.patch.yml'), 'utf8');
const localeEn = JSON.parse(readFileSync(join(pkgDir, 'locale/en.json'), 'utf8'));
const localeZh = JSON.parse(readFileSync(join(pkgDir, 'locale/zh.json'), 'utf8'));
const readmeText = readFileSync(join(pkgDir, 'README.md'), 'utf8');

function checkManifest(pkg) {
  assert.equal(pkg.name, 'dsh-plugin-workspace-recency');
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/u, 'version must be semver');
  assert.equal(pkg.private, undefined, 'published package must not be private');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.author, 'godky');
  assert.match(pkg.description ?? '', /workspace/iu, 'description must describe the workspace behavior');
  assert.match(pkg.engines?.dsh ?? '', /^>=\d+\.\d+\.\d+/u);
  assert.equal(typeof pkg.scripts?.test, 'string');
  assert.equal(pkg.scripts?.test, 'node --test');
  for (const script of ['preinstall', 'install', 'postinstall', 'prepare']) {
    assert.equal(pkg.scripts?.[script], undefined, `must not declare install-time script ${script}`);
  }
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh?.client, undefined, 'this plugin is host-only and must not declare a browser half');
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies', 'bundledDependencies', 'bundleDependencies']) {
    assert.equal(Object.keys(pkg[field] ?? {}).length, 0, `package must not declare ${field}`);
  }
  assert.equal(pkg.main, './src/index.mjs');
  assert.deepEqual(Object.keys(pkg.exports ?? {}).sort(), ['.', './icon', './locale/*.json', './package.json']);
  assert.equal(pkg.exports['.'], './src/index.mjs');
  assert.equal(pkg.exports['./package.json'], './package.json');
  assert.equal(pkg.exports['./icon'], './icon.svg');
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json');
  assert.equal(pkg.repository?.type, 'git');
  assert.equal(pkg.repository?.url, 'https://github.com/godky/dsh-plugin-workspace-recency');
  assert.equal(pkg.homepage, 'https://github.com/godky/dsh-plugin-workspace-recency');
  assert.match(pkg.bugs?.url ?? '', /^https:\/\/github\.com\/godky\/dsh-plugin-workspace-recency\/issues$/u);
  assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.length > 0, 'keywords must be present');
  for (const required of ['src', 'docs', 'locale', 'icon.svg', 'cordis.patch.yml', 'README.md', 'CHANGELOG.md', 'LICENSE']) {
    assert.ok(Array.isArray(pkg.files) && pkg.files.includes(required), `files must include ${required}`);
    assert.ok(existsSync(join(pkgDir, required)), `declared file ${required} must exist`);
  }
  assert.equal(existsSync(join(pkgDir, pkg.main)), true, 'main entry must exist');
}

function checkPatchLayer(text) {
  assert.match(text, /^- insert:\r?\n[ \t]+- id: workspace-recency\r?\n[ \t]+name: 'dsh-plugin-workspace-recency'\r?$/mu,
    'patch layer must directly insert the plugin row with no gate');
  assert.equal((text.match(/^[ \t]+- id:/gmu) ?? []).length, 1, 'patch layer must insert exactly one plugin row');
  assert.equal((text.match(/^[ \t]+name:/gmu) ?? []).length, 1, 'patch layer must declare exactly one plugin name');
  assert.doesNotMatch(text, /cordis:group|\bgroup:\s*true\b|\binject:/u,
    'patch layer must not wrap the plugin in a gated group');
  assert.doesNotMatch(text, /^\s+isolate:/mu);
  assert.doesNotMatch(text, /^\s+(permission|sandbox):/mu);
}

function checkDetailPage(locale, language) {
  const detailPath = join(pkgDir, locale.meta.detail);
  assert.ok(locale.meta.title?.trim(), `${language} title is required`);
  assert.ok(locale.meta.description?.trim(), `${language} description is required`);
  assert.notEqual(locale.meta.detail, 'README.md', `${language} meta.detail must not point to README.md`);
  assert.ok(manifest.files.some((file) => locale.meta.detail === file || locale.meta.detail.startsWith(`${file}/`)),
    `${locale.meta.detail} must ship in the package`);
  const content = readFileSync(detailPath, 'utf8');
  const [heading] = content.split(/\r?\n/u, 1);
  assert.equal(heading, `# ${locale.meta.title}`);
  // P10: concise user-facing copy without internal implementation terms or escaping links.
  assert.doesNotMatch(content, /\]\(\s*\.\.\//u, `${language} detail page must not link outside package`);
  assert.doesNotMatch(content, /cordis|ctx\.[A-Za-z]|workspaceRegistry|insertBefore|sessionController|session\/event/iu,
    `${language} detail page must stay user-facing`);
  assert.doesNotMatch(content, /恢复原来的工作区顺序|restores the original workspace order/iu,
    `${language} detail page must not promise restoring the original order on disable`);
  assert.ok(content.length <= 1500, `${language} detail page should fit one screen`);
  assert.match(content, /## (?:主要功能|Features)/u);
  assert.match(content, /## (?:使用方式|Usage)/u);
}

function checkReadme(text) {
  assert.match(text, /^状态：可用$/mu, 'README must declare 状态：可用');
  assert.match(text, /真实\s*DSH\s*宿主.*实测通过/u, 'README must state real-host verification passed');
  assert.doesNotMatch(text, /尚未实测/u, 'README must not keep the stale unverified caveat');
  assert.doesNotMatch(text, /停用本插件[^。\n]*恢复(?:宿主)?原有(?:的)?工作区顺序/u,
    'README must not promise restoring the original order on disable');
  assert.match(text, /node --test/u, 'README must document the test command');
  assert.match(text, /dsh plugin --profile \S+ add dsh-plugin-workspace-recency/u,
    'README must document installing through dsh plugin add');
  assert.match(text, /添加插件/u, 'README must document installing through the DSH plugin page');
  assert.match(text, /设置 → 插件/u, 'README must document enabling and disabling the plugin');
}

function checkLogBoundary(indexText, recencyText) {
  assert.match(indexText, /Array\.isArray\(registry\?\.archivedSessionIds\)/u,
    'admission must require workspaceRegistry.archivedSessionIds as an array');
  assert.match(recencyText, /describeFailure/u, 'runtime failures must go through the sanitizer in errors.mjs');
  assert.doesNotMatch(indexText, /\berror\??\.message\b/u, 'entry must not log raw host error messages');
  assert.doesNotMatch(recencyText, /\berror\??\.message\b/u, 'runtime must not copy raw host error messages');
}

function keyTree(obj, prefix = '') {
  return Object.keys(obj).sort().flatMap((key) => {
    const value = obj[key];
    const next = prefix ? `${prefix}.${key}` : key;
    return value && typeof value === 'object' && !Array.isArray(value) ? keyTree(value, next) : [next];
  });
}

test('package manifest, files, and locale parity satisfy bundle closure and P10 rules', () => {
  checkManifest(manifest);
  assert.deepEqual(keyTree(localeEn), keyTree(localeZh));
  checkReadme(readmeText);
  checkDetailPage(localeZh, 'zh');
  checkDetailPage(localeEn, 'en');
});

test('cordis.patch.yml directly inserts the plugin into a standard DSH bundle', () => {
  checkPatchLayer(patchText);
});

test('module boundaries keep host state in recency.mjs and pure planning in plan.mjs', () => {
  const indexText = readFileSync(join(pkgDir, 'src', 'index.mjs'), 'utf8');
  const recencyText = readFileSync(join(pkgDir, 'src', 'recency.mjs'), 'utf8');
  assert.doesNotMatch(indexText, /\blet\s+[A-Za-z_$]/u, 'P2: entry index.mjs must not hold mutable state');
  assert.doesNotMatch(indexText, /\.insertBefore\s*\(/u, 'P2: entry index.mjs must not perform reorder writes');
  assert.doesNotMatch(indexText, /\.list\s*\(/u, 'P2: entry index.mjs must not read host data directly');
  checkLogBoundary(indexText, recencyText);

  const planText = readFileSync(join(pkgDir, 'src', 'plan.mjs'), 'utf8');
  assert.doesNotMatch(planText, /workspaceRegistry|sessionController|ctx\.|Date\.now|Math\.random/u,
    'plan.mjs must stay pure and deterministic');

  const files = readdirSync(join(pkgDir, 'src'));
  assert.deepEqual(files.sort(), ['errors.mjs', 'index.mjs', 'plan.mjs', 'recency.mjs']);
});

test('P9 mutation proof: package-shape guards fail when violated', () => {
  assert.throws(() => checkManifest({ ...manifest, scripts: { ...manifest.scripts, postinstall: 'echo bad' } }), /postinstall/u);
  assert.throws(() => checkManifest({ ...manifest, private: true }), /private/u);
  assert.throws(() => checkManifest({ ...manifest, name: '@scope/dsh-plugin-workspace-recency' }),
    /dsh-plugin-workspace-recency/u);
  assert.throws(() => checkManifest({ ...manifest, peerDependencies: { '@scope/other-bundle': 'workspace:*' } }),
    /peerDependencies/u);
  assert.throws(() => checkManifest({ ...manifest, dependencies: { 'left-pad': '1.0.0' } }), /dependencies/u);
  assert.throws(() => checkManifest({ ...manifest, dsh: { ...manifest.dsh, client: { platform: 'web' } } }), /host-only/u);
  assert.throws(() => checkPatchLayer(patchText.replace('- insert:',
    "- insert:\n    - id: gate\n      name: cordis:group\n      group: true\n      inject: { someService: true }")),
  /directly insert/u);
  assert.throws(() => checkPatchLayer(patchText.replace("'dsh-plugin-workspace-recency'", "'@scope/dsh-plugin-workspace-recency'")),
    /directly insert/u);
  assert.throws(() => checkPatchLayer(`${patchText}- insert:\n    - id: extra\n      name: 'extra'\n`), /exactly one/u);
  assert.throws(() => checkDetailPage({ meta: { ...localeZh.meta, detail: 'README.md' } }, 'zh'), /README\.md/u);
  assert.throws(() => checkDetailPage({ meta: { ...localeZh.meta, title: 'Wrong' } }, 'zh'), /strictly equal/u);
  assert.throws(() => checkReadme(readmeText.replace('状态：可用', '状态：规划')), /状态：可用/u);
  assert.throws(() => checkReadme(`${readmeText}\n停用本插件即可恢复宿主原有工作区顺序`), /must not promise/u);
  const indexText = readFileSync(join(pkgDir, 'src', 'index.mjs'), 'utf8');
  const recencyText = readFileSync(join(pkgDir, 'src', 'recency.mjs'), 'utf8');
  assert.throws(() => checkLogBoundary(indexText.replaceAll('archivedSessionIds', 'archived'), recencyText), /archivedSessionIds/u);
  assert.throws(() => checkLogBoundary(indexText, recencyText.replaceAll('describeFailure', 'describe')), /sanitizer/u);
  assert.throws(() => checkLogBoundary(`${indexText}\nerror.message`, recencyText), /raw host error messages/u);
});
