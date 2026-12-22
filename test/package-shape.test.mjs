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
const readmeZhText = readFileSync(join(pkgDir, 'README.zh.md'), 'utf8');
const clientText = readFileSync(join(pkgDir, manifest.exports['./client']), 'utf8');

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
  assert.equal(pkg.dsh?.client?.platform, 'web', 'client half must target the web platform');
  assert.ok(Array.isArray(pkg.dsh?.client?.inject) && pkg.dsh.client.inject.length > 0,
    'client declaration must list its package edges');
  for (const edge of pkg.dsh?.client?.inject ?? []) {
    assert.match(edge, /^@deepseek-ai\/dsh-client-[a-z0-9-]+$/u, `client inject edge ${edge} must name a client package row`);
  }
  assert.equal(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-primitives'), false,
    'client declaration must not request ui-primitives; icons are inlined');
  assert.equal(pkg.keywords?.includes('dsh-host-plugin'), false, 'keywords must not claim the package is host-only');
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies', 'bundledDependencies', 'bundleDependencies']) {
    assert.equal(Object.keys(pkg[field] ?? {}).length, 0, `package must not declare ${field}`);
  }
  assert.equal(pkg.main, './src/index.mjs');
  assert.deepEqual(Object.keys(pkg.exports ?? {}).sort(), ['.', './client', './icon', './locale/*.json', './package.json']);
  assert.equal(pkg.exports['.'], './src/index.mjs');
  assert.equal(pkg.exports['./client'], './lib/client.js', 'exports ./client must point to ./lib/client.js');
  assert.equal(pkg.exports['./package.json'], './package.json');
  assert.equal(pkg.exports['./icon'], './icon.svg');
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json');
  assert.equal(pkg.repository?.type, 'git');
  assert.equal(pkg.repository?.url, 'https://github.com/godky/dsh-plugin-workspace-recency');
  assert.equal(pkg.homepage, 'https://github.com/godky/dsh-plugin-workspace-recency');
  assert.match(pkg.bugs?.url ?? '', /^https:\/\/github\.com\/godky\/dsh-plugin-workspace-recency\/issues$/u);
  assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.length > 0, 'keywords must be present');
  for (const required of ['src', 'lib/client.js', 'docs', 'locale', 'icon.svg', 'cordis.patch.yml', 'README.md', 'README.zh.md', 'CHANGELOG.md', 'LICENSE']) {
    assert.ok(Array.isArray(pkg.files) && pkg.files.includes(required), `files must include ${required}`);
    assert.ok(existsSync(join(pkgDir, required)), `declared file ${required} must exist`);
  }
  assert.equal(existsSync(join(pkgDir, pkg.main)), true, 'main entry must exist');
  assert.equal(existsSync(join(pkgDir, pkg.exports['./client'])), true, 'client bundle must exist');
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
  assert.match(content, /置顶|\bpin(?:ned)?\b/iu, `${language} detail page must document workspace pinning`);
  assert.match(content, /图钉标识|pin marker/iu, `${language} detail page must document the pinned-row marker`);
  if (language === 'zh') {
    assert.match(content, /最近[^\n]*会话[^\n]*活跃时间|最近会话排序/u,
      'zh detail page must document recent-session pinned ordering');
  } else {
    assert.match(content, /recent-session order|recent session activity/iu,
      'en detail page must document recent-session pinned ordering');
  }
}

function checkReadme(text, language) {
  if (language === 'zh') {
    assert.match(text, /^状态：可用$/mu, 'zh README must declare 状态：可用');
    assert.match(text, /真实\s*DSH\s*宿主.*实测通过/u, 'zh README must state real-host verification passed');
    assert.match(text, /尚待真实宿主验证/u, 'zh README must contain 尚待真实宿主验证 for the pin feature');
    assert.doesNotMatch(text, /尚未实测/u, 'zh README must not keep the stale unverified caveat');
    assert.doesNotMatch(text, /停用本插件[^。\n]*恢复(?:宿主)?原有(?:的)?工作区顺序/u,
      'zh README must not promise restoring the original order on disable');
    assert.match(text, /添加插件/u, 'zh README must document installing through the DSH plugin page');
    assert.match(text, /设置 → 插件/u, 'zh README must document enabling and disabling the plugin');
    assert.match(text, /图钉标识/u, 'zh README must document the pinned-row pin marker');
    assert.match(text, /DOM 增强/u, 'zh README must describe the pin marker as a DOM enhancement');
    assert.match(text, /结构变化时自动降级/u, 'zh README must document marker degradation on sidebar DOM changes');
    assert.match(text, /最近[^\n]*会话[^\n]*活跃时间/u, 'zh README must document recent-session pinned ordering');
    assert.match(text, /取消置顶[^\n]*剩余置顶区块[^\n]*排序/u, 'zh README must document sorted remaining pins after unpin');
    assert.doesNotMatch(text, /按最近一次置顶的先后/u, 'zh README must not keep the old most-recently-pinned ordering');
  } else {
    assert.match(text, /^Status: Ready$/mu, 'en README must declare Status: Ready');
    assert.match(text, /verified[^\n]*real\s+DSH\s+host|real\s+DSH\s+host[^\n]*verified/iu,
      'en README must state real-host verification passed');
    assert.match(text, /Pending real-host verification[^\n]*pin/iu,
      'en README must contain Pending real-host verification for the pin feature');
    assert.doesNotMatch(text, /not yet tested|尚未实测/iu, 'en README must not keep the stale unverified caveat');
    assert.doesNotMatch(text, /disabl\w+[^.\n]*restor\w*[^.\n]*original workspace order/iu,
      'en README must not promise restoring the original order on disable');
    assert.match(text, /Add Plugin/iu, 'en README must document installing through the DSH plugin page');
    assert.match(text, /Settings → Plugins/u, 'en README must document enabling and disabling the plugin');
    assert.match(text, /pin marker/iu, 'en README must document the pinned-row pin marker');
    assert.match(text, /DOM enhancement/iu, 'en README must describe the pin marker as a DOM enhancement');
    assert.match(text, /silently (?:degrades|hides)/iu, 'en README must document marker degradation on sidebar DOM changes');
    assert.match(text, /most recent qualifying session activity/iu,
      'en README must document recent-session pinned ordering');
    assert.match(text, /remaining pinned block stays[^\n]*sorted by recent session activity/iu,
      'en README must document sorted remaining pins after unpin');
    assert.doesNotMatch(text, /pinned block keeps its pin order/iu,
      'en README must not keep the old pinned-order behavior');
  }
  assert.match(text, /node --test/u, `${language} README must document how to run tests`);
  assert.match(text, /dsh plugin --profile \S+ add dsh-plugin-workspace-recency/u,
    `${language} README must document installing through dsh plugin add`);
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
  checkReadme(readmeText, 'en');
  checkReadme(readmeZhText, 'zh');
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
  assert.deepEqual(files.sort(), ['errors.mjs', 'index.mjs', 'pins.mjs', 'plan.mjs', 'recency.mjs', 'routes.mjs']);
});

const CLIENT_SERVICE_PACKAGES = Object.freeze({
  contextMenus: '@deepseek-ai/dsh-client-ui-context-menu',
  slots: '@deepseek-ai/dsh-client-ui-renderer',
  locale: '@deepseek-ai/dsh-client-locale',
});

function checkClientEdges(pkg, text) {
  const match = /var inject = \[([^\]]*)\]/u.exec(text);
  assert.ok(match, 'client bundle must declare its Cordis inject list');
  const services = [...match[1].matchAll(/'([^']+)'/gu)].map((entry) => entry[1]).sort();
  assert.deepEqual(services, ['contextMenus', 'locale', 'slots'],
    'client bundle must inject exactly contextMenus, slots and locale');
  const expectedEdges = services.map((service) => {
    const edge = CLIENT_SERVICE_PACKAGES[service];
    assert.ok(edge, `client service ${service} must map to a package edge`);
    return edge;
  }).sort();
  assert.deepEqual([...pkg.dsh.client.inject].sort(), expectedEdges,
    'dsh.client.inject must list the package providers for contextMenus, slots and locale');
}

test('client declaration package edges correspond to contextMenus, slots and locale injections', () => {
  checkClientEdges(manifest, clientText);
});

test('client bundle is a self-contained DSH lazy-CJS registration using only shared platform modules', () => {
  const clientPath = join(pkgDir, manifest.exports['./client']);
  assert.equal(existsSync(clientPath), true, 'client bundle must exist');
  const text = readFileSync(clientPath, 'utf8');
  assert.match(text, /window\.__ModuleLoader__\.load\(\{/u, 'client bundle must register through the DSH module loader');
  assert.match(text, /id:\s*'dsh-plugin-workspace-recency'/u, 'client bundle registration id must equal the package name');
  assert.match(text, /factory:\s*\(require\)\s*=>/u, 'client bundle must export one factory');
  const requires = [...text.matchAll(/require\(\s*(['"])([^'"]+)\1\s*\)/gu)].map((match) => match[2]);
  assert.deepEqual(requires, ['react'],
    'client bundle may only require shared baseline platform modules');
  assert.doesNotMatch(text, /dsh-client-ui-primitives/u,
    'client bundle must inline its SVG pin icons instead of requiring ui-primitives');
  assert.match(text, /viewBox:\s*'0 0 16 16'/u, 'client bundle must render inline SVG pin icons');
  assert.doesNotMatch(text, /from\s+['"]\.\.?\/|import\s*\(/u, 'client bundle must not load relative chunks or imports');
  assert.match(text, /target:\s*'workspace'/u, 'client bundle must contribute to the workspace context menu');
  assert.match(text, /observe:\s*function/u, 'client bundle must expose reactive menu observation');
  assert.match(text, /api\/workspace-recency\.pins/u, 'client bundle must use the document-relative pin route');
});

test('P9 mutation proof: package-shape guards fail when violated', () => {
  assert.throws(() => checkManifest({ ...manifest, scripts: { ...manifest.scripts, postinstall: 'echo bad' } }), /postinstall/u);
  assert.throws(() => checkManifest({ ...manifest, private: true }), /private/u);
  assert.throws(() => checkManifest({ ...manifest, name: '@scope/dsh-plugin-workspace-recency' }),
    /dsh-plugin-workspace-recency/u);
  assert.throws(() => checkManifest({ ...manifest, peerDependencies: { '@scope/other-bundle': 'workspace:*' } }),
    /peerDependencies/u);
  assert.throws(() => checkManifest({ ...manifest, dependencies: { 'left-pad': '1.0.0' } }), /dependencies/u);
  assert.throws(() => checkManifest({ ...manifest, dsh: { ...manifest.dsh, client: { ...manifest.dsh.client, platform: 'node' } } }),
    /web platform/u);
  assert.throws(() => checkManifest({ ...manifest, dsh: { ...manifest.dsh, client: undefined } }), /web platform/u);
  assert.throws(() => checkManifest({ ...manifest, dsh: { ...manifest.dsh, client: { platform: 'web', inject: ['bad edge'] } } }),
    /inject edge/u);
  assert.throws(() => checkManifest({ ...manifest, dsh: { ...manifest.dsh, client: {
    ...manifest.dsh.client, inject: [...manifest.dsh.client.inject, '@deepseek-ai/dsh-client-ui-primitives'],
  } } }), /ui-primitives/u);
  assert.throws(() => checkManifest({ ...manifest, keywords: [...manifest.keywords, 'dsh-host-plugin'] }), /host-only/u);
  assert.throws(() => checkClientEdges({
    ...manifest,
    dsh: { ...manifest.dsh, client: {
      ...manifest.dsh.client,
      inject: manifest.dsh.client.inject.filter((edge) => edge !== '@deepseek-ai/dsh-client-ui-renderer'),
    } },
  }, clientText), /providers for contextMenus, slots and locale/u);
  assert.throws(() => checkReadme(readmeText.replace('Pending real-host verification', 'Covered elsewhere'), 'en'),
    /Pending real-host verification/u);
  assert.throws(() => checkReadme(readmeZhText.replace('尚待真实宿主验证', '已验证'), 'zh'),
    /尚待真实宿主验证/u);
  assert.throws(() => checkManifest({ ...manifest, exports: { ...manifest.exports, './client': './lib/missing.js' } }),
    /exports \.\/client|client bundle must exist/u);
  assert.throws(() => checkManifest({ ...manifest, exports: { ...manifest.exports, './client': undefined } }), /\.\/client/u);
  assert.throws(() => checkManifest({ ...manifest, files: manifest.files.filter((file) => file !== 'lib/client.js') }),
    /lib\/client\.js/u);
  assert.throws(() => checkManifest({ ...manifest, files: manifest.files.filter((file) => file !== 'README.zh.md') }),
    /README\.zh\.md/u);
  assert.throws(() => checkPatchLayer(patchText.replace('- insert:',
    "- insert:\n    - id: gate\n      name: cordis:group\n      group: true\n      inject: { someService: true }")),
  /directly insert/u);
  assert.throws(() => checkPatchLayer(patchText.replace("'dsh-plugin-workspace-recency'", "'@scope/dsh-plugin-workspace-recency'")),
    /directly insert/u);
  assert.throws(() => checkPatchLayer(`${patchText}- insert:\n    - id: extra\n      name: 'extra'\n`), /exactly one/u);
  assert.throws(() => checkDetailPage({ meta: { ...localeZh.meta, detail: 'README.md' } }, 'zh'), /README\.md/u);
  assert.throws(() => checkDetailPage({ meta: { ...localeZh.meta, title: 'Wrong' } }, 'zh'), /strictly equal/u);
  assert.throws(() => checkReadme(readmeText.replace('Status: Ready', 'Status: Planned'), 'en'), /Status: Ready/u);
  assert.throws(() => checkReadme(`${readmeText}\nDisabling the plugin restores the original workspace order.`, 'en'),
    /must not promise/u);
  assert.throws(() => checkReadme(readmeZhText.replace('状态：可用', '状态：规划'), 'zh'), /状态：可用/u);
  assert.throws(() => checkReadme(`${readmeZhText}\n停用本插件即可恢复宿主原有工作区顺序`, 'zh'), /must not promise/u);
  const indexText = readFileSync(join(pkgDir, 'src', 'index.mjs'), 'utf8');
  const recencyText = readFileSync(join(pkgDir, 'src', 'recency.mjs'), 'utf8');
  assert.throws(() => checkLogBoundary(indexText.replaceAll('archivedSessionIds', 'archived'), recencyText), /archivedSessionIds/u);
  assert.throws(() => checkLogBoundary(indexText, recencyText.replaceAll('describeFailure', 'describe')), /sanitizer/u);
  assert.throws(() => checkLogBoundary(`${indexText}\nerror.message`, recencyText), /raw host error messages/u);
});
