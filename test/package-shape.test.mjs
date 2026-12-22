import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PIN_ROUTE_PATH } from '../src/routes.mjs';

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
  assert.equal(pkg.dsh?.client?.immediately, undefined,
    'client must stay on the lazy tier and must not declare stage-one immediately prefetch');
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

function detailPageLength(content) {
  // Git checkouts on Windows may convert LF to CRLF; the one-screen budget is
  // based on the normalized text length so either checkout passes alike.
  return content.replace(/\r\n/g, '\n').length;
}

function checkDetailContent(content, locale, language) {
  const [heading] = content.split(/\r?\n/u, 1);
  assert.equal(heading, `# ${locale.meta.title}`);
  // P10: concise user-facing copy without internal implementation terms or escaping links.
  assert.doesNotMatch(content, /\]\(\s*\.\.\//u, `${language} detail page must not link outside package`);
  assert.doesNotMatch(content, /cordis|ctx\.[A-Za-z]|workspaceRegistry|insertBefore|sessionController|session\/event/iu,
    `${language} detail page must stay user-facing`);
  assert.doesNotMatch(content, /恢复原来的工作区顺序|restores the original workspace order/iu,
    `${language} detail page must not promise restoring the original order on disable`);
  assert.ok(detailPageLength(content) <= 1500, `${language} detail page should fit one screen`);
  assert.match(content, /## (?:主要功能|Features)/u);
  assert.match(content, /## (?:使用方式|Usage)/u);
  assert.match(content, /置顶|\bpin(?:ned)?\b/iu, `${language} detail page must document workspace pinning`);
  assert.match(content, /图钉标识|pin marker/iu, `${language} detail page must document the pinned-row marker`);
  if (language === 'zh') {
    assert.match(content, /最近[^\n]*会话[^\n]*活跃时间|最近会话排序/u,
      'zh detail page must document recent-session pinned ordering');
    assert.match(content, /非负有限数字/u,
      'zh detail page must document non-negative finite activity time');
  } else {
    assert.match(content, /recent-session order|recent session activity/iu,
      'en detail page must document recent-session pinned ordering');
    assert.match(content, /non-negative finite/iu,
      'en detail page must document non-negative finite activity time');
  }
}

function checkDetailPage(locale, language) {
  const detailPath = join(pkgDir, locale.meta.detail);
  assert.ok(locale.meta.title?.trim(), `${language} title is required`);
  assert.ok(locale.meta.description?.trim(), `${language} description is required`);
  assert.notEqual(locale.meta.detail, 'README.md', `${language} meta.detail must not point to README.md`);
  assert.ok(manifest.files.some((file) => locale.meta.detail === file || locale.meta.detail.startsWith(`${file}/`)),
    `${locale.meta.detail} must ship in the package`);
  const content = readFileSync(detailPath, 'utf8');
  checkDetailContent(content, locale, language);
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
    assert.match(text, /权限/u, 'zh README must document the optional access gate');
    assert.match(text, /30 秒/u, 'zh README must document failure-notice throttling');
    assert.match(text, /焦点/u, 'zh README must document page-focus refresh');
    assert.match(text, /集合无变化|集合未变化|无变化/u, 'zh README must document unchanged-set dedupe');
    assert.match(text, /非负有限数字/u, 'zh README must document non-negative finite activity time');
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
    assert.match(text, /access service/iu, 'en README must document the optional access gate');
    assert.match(text, /30 seconds/iu, 'en README must document failure-notice throttling');
    assert.match(text, /window focus/iu, 'en README must document page-focus refresh');
    assert.match(text, /unchanged pinned/iu, 'en README must document unchanged-set dedupe');
    assert.match(text, /non-negative finite/iu, 'en README must document non-negative finite activity time');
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
  assert.match(text, /'remoteAccess'/u, 'client bundle must consult the optional remoteAccess service');
  assert.match(text, /'workspace\/insertBefore'/u, 'client bundle must check the workspace reorder permission action');
  assert.match(text, /'visibilitychange'/u, 'client bundle must refresh on visible-tab changes');
});

function normalizePackPath(filePath) {
  return filePath.split(sep).join('/');
}

function collectFilesRecursively(absoluteDir, relativeDir, files) {
  for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
    const absolute = join(absoluteDir, entry.name);
    const relative = `${relativeDir}/${entry.name}`;
    if (entry.isDirectory()) collectFilesRecursively(absolute, relative, files);
    else if (entry.isFile()) files.add(relative);
  }
}

function declaredPackageFiles(pkg) {
  const files = new Set(['package.json']);
  for (const entry of pkg.files ?? []) {
    const normalizedEntry = normalizePackPath(entry);
    const absolute = join(pkgDir, entry);
    const stats = statSync(absolute);
    if (stats.isDirectory()) collectFilesRecursively(absolute, normalizedEntry, files);
    else if (stats.isFile()) files.add(normalizedEntry);
  }
  return [...files].sort();
}

function checkPackedPaths(pkg, packedPaths) {
  const actual = [...packedPaths].map(normalizePackPath).sort();
  const expected = declaredPackageFiles(pkg);
  assert.deepEqual(actual, expected,
    'npm pack output must contain exactly the files declared in package.json files (plus package.json)');
  for (const forbidden of ['test/', 'node_modules/', '.workbuddy/', '.github/', 'scripts/', 'src/test/']) {
    assert.equal(actual.some((file) => file.startsWith(forbidden)), false,
      `pack must not include ${forbidden}**`);
  }
  for (const file of actual) {
    assert.doesNotMatch(file, /(?:^|\/)(?:test|tests|node_modules|\.workbuddy|\.git|\.github|scripts)(?:\/|$)/u,
      `pack must not include repository-only path ${file}`);
  }
  for (const [subpath, target] of Object.entries(pkg.exports ?? {})) {
    assert.equal(typeof target, 'string', `export ${subpath} must be a string target`);
    const normalizedTarget = target.replace(/^\.\//u, '');
    if (normalizedTarget.includes('*')) {
      const escaped = normalizedTarget.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
      const pattern = new RegExp(`^${escaped.join('[^/]+')}$`, 'u');
      assert.ok(actual.some((file) => pattern.test(file)),
        `export ${subpath} (${target}) must match at least one packed file`);
    } else {
      assert.ok(actual.includes(normalizedTarget),
        `export ${subpath} target ${target} must be present in the package`);
    }
  }
}

function parseNpmPackDryRunReport(stdout) {
  const text = String(stdout).trim();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (firstError) {
    const start = text.search(/[[{]/u);
    const end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
    if (start < 0 || end <= start) throw firstError;
    parsed = JSON.parse(text.slice(start, end + 1));
  }
  let entries;
  if (Array.isArray(parsed)) {
    entries = parsed;
  } else if (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.files)) {
    entries = [parsed];
  } else if (parsed !== null && typeof parsed === 'object') {
    entries = Object.values(parsed).filter(
      (entry) => entry !== null && typeof entry === 'object' && Array.isArray(entry.files),
    );
  } else {
    entries = [];
  }
  assert.equal(entries.length, 1,
    'npm pack --dry-run --json must report exactly one package with a files array (npm 11 array or npm 12 keyed object)');
  assert.ok(Array.isArray(entries[0]?.files), 'npm pack report must contain a files array');
  return entries[0];
}

function readNpmPackDryRun() {
  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npmCommand, ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: pkgDir,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    timeout: 60_000,
    env: { ...process.env, NO_UPDATE_NOTIFIER: '1', npm_config_update_notifier: 'false' },
  });
  assert.equal(result.error, undefined, `npm pack failed to start: ${result.error?.message ?? 'unknown error'}`);
  assert.equal(result.status, 0,
    `npm pack --dry-run --json exited with status ${result.status}: ${result.stderr}`);
  try {
    return parseNpmPackDryRunReport(result.stdout);
  } catch (error) {
    assert.fail(`npm pack --dry-run --json returned an unusable report: ${error.message}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`);
  }
}

function checkPinRouteSync(text) {
  assert.match(PIN_ROUTE_PATH, /^\/[A-Za-z0-9._/-]+$/u, 'Host PIN_ROUTE_PATH must be an absolute route path');
  const match = /var PIN_ROUTE = '([^']+)';/u.exec(text);
  assert.ok(match, 'client bundle must declare PIN_ROUTE');
  assert.equal(match[1], PIN_ROUTE_PATH.replace(/^\/+/u, ''),
    'client PIN_ROUTE must equal Host PIN_ROUTE_PATH without its leading slash');
  assert.doesNotMatch(match[1], /^\//u, 'client PIN_ROUTE must stay document-relative');
}

function indentWidth(line) {
  return line.length - line.trimStart().length;
}

function stripConditionExpression(value) {
  let text = typeof value === 'string' ? value.trim() : '';
  const wrapped = /^\$\{\{\s*([\s\S]*?)\s*\}\}$/u.exec(text);
  if (wrapped !== null) text = wrapped[1].trim();
  return text;
}

function parseIndentedProperties(lines, indent) {
  const properties = {};
  for (const line of lines) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (indentWidth(line) !== indent) continue;
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/u.exec(line.trim());
    if (match !== null) properties[match[1]] = match[2].trim();
  }
  return properties;
}

function parseReleaseWorkflow(text) {
  const lines = text.replace(/\r\n?/gu, '\n').split('\n');
  const top = {};
  let current = null;
  for (const line of lines) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (indentWidth(line) === 0) {
      const match = /^([A-Za-z0-9_-]+):\s*(.*)$/u.exec(line);
      if (match !== null) {
        current = { inline: match[2].trim(), lines: [] };
        top[match[1]] = current;
      } else {
        current = null;
      }
    } else if (current !== null) {
      current.lines.push(line);
    }
  }
  const jobs = {};
  let job = null;
  for (const line of top.jobs?.lines ?? []) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const header = /^ {2}([A-Za-z0-9_-]+):\s*$/u.exec(line);
    if (header !== null) {
      job = { lines: [], properties: {}, steps: [] };
      jobs[header[1]] = job;
    } else if (job !== null) {
      job.lines.push(line);
    }
  }
  for (const currentJob of Object.values(jobs)) {
    let currentProperty = null;
    let currentStep = null;
    for (const line of currentJob.lines) {
      if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
      const indent = indentWidth(line);
      if (indent === 4) {
        const match = /^ {4}([A-Za-z0-9_-]+):\s*(.*)$/u.exec(line);
        if (match !== null) {
          currentProperty = { inline: match[2].trim(), lines: [] };
          currentJob.properties[match[1]] = currentProperty;
        } else {
          currentProperty = null;
        }
        currentStep = null;
      } else if (indent === 6 && line.startsWith('      - ')) {
        const match = /^ {6}- ([A-Za-z0-9_-]+):\s*(.*)$/u.exec(line);
        currentStep = { lines: [line], properties: {} };
        if (match !== null) currentStep.properties[match[1]] = match[2].trim();
        currentProperty = null;
        currentJob.steps.push(currentStep);
      } else if (currentStep !== null) {
        if (indent === 8) {
          const match = /^ {8}([A-Za-z0-9_-]+):\s*(.*)$/u.exec(line);
          if (match !== null) currentStep.properties[match[1]] = match[2].trim();
        }
        currentStep.lines.push(line);
      } else if (currentProperty !== null) {
        currentProperty.lines.push(line);
      }
    }
  }
  return {
    top,
    permissions: parseIndentedProperties(top.permissions?.lines ?? [], 2),
    jobs,
  };
}

function checkReleaseTriggers(onEntry) {
  assert.ok(onEntry, 'release workflow must trigger on v* tags only');
  assert.equal(onEntry.inline, '', 'release workflow must trigger on v* tags only (block mapping)');
  const lines = onEntry.lines.filter((line) => line.trim() !== '' && !line.trimStart().startsWith('#'));
  assert.ok(lines.length > 0, 'release workflow must trigger on v* tags only');
  const triggerIndent = Math.min(...lines.map(indentWidth));
  const triggerKeys = [];
  for (const line of lines.filter((candidate) => indentWidth(candidate) === triggerIndent)) {
    const match = /^\s*([A-Za-z0-9_-]+):\s*$/u.exec(line);
    assert.ok(match, 'release workflow must trigger on v* tags only (block mapping entries)');
    triggerKeys.push(match[1]);
  }
  assert.deepEqual(triggerKeys, ['push'],
    'release workflow must trigger on v* tags only (no extra trigger events)');
  const pushLines = lines.filter((line) => indentWidth(line) > triggerIndent);
  assert.ok(pushLines.length > 0, 'release workflow must trigger on v* tags only (push.tags)');
  const pushIndent = Math.min(...pushLines.map(indentWidth));
  const pushKeys = [];
  for (const line of pushLines.filter((candidate) => indentWidth(candidate) === pushIndent)) {
    const match = /^\s*([A-Za-z0-9_-]+):\s*$/u.exec(line);
    assert.ok(match, 'release workflow must trigger on v* tags only (push block mapping entries)');
    pushKeys.push(match[1]);
  }
  assert.deepEqual(pushKeys, ['tags'],
    'release workflow must trigger on v* tags only (push.tags only)');
  const tagLines = pushLines.filter((line) => indentWidth(line) > pushIndent);
  assert.ok(tagLines.length > 0, 'release workflow must trigger on v* tags only (tags list)');
  const tagIndent = Math.min(...tagLines.map(indentWidth));
  const tagValues = [];
  for (const line of tagLines) {
    assert.equal(indentWidth(line), tagIndent,
      'release workflow must trigger on v* tags only (flat tags list)');
    const match = /^\s*-\s+['"]?([^'"\s#]+)['"]?\s*(?:#.*)?$/u.exec(line);
    assert.ok(match, 'release workflow must trigger on v* tags only (tags list entries)');
    tagValues.push(match[1]);
  }
  assert.deepEqual(tagValues, ['v*'],
    'release workflow must trigger on v* tags only (single v* tag filter)');
}

function checkVerifyPermissions(permissions) {
  if (permissions === undefined) return;
  assert.equal(permissions.inline, '',
    'verify job must not receive inline permissions; omit it or use block-format read scopes');
  const lines = permissions.lines.filter((line) => line.trim() !== '' && !line.trimStart().startsWith('#'));
  assert.ok(lines.length > 0,
    'verify job must not receive an empty permissions block; omit it or use block-format read scopes');
  const scopeIndent = Math.min(...lines.map(indentWidth));
  for (const line of lines) {
    assert.equal(indentWidth(line), scopeIndent,
      'verify job must not receive malformed permissions; use a flat block mapping of read scopes');
    const match = /^\s*([A-Za-z0-9_-]+):\s*(\S+)\s*$/u.exec(line);
    assert.ok(match, 'verify job must not receive malformed permissions; use block-format scope: read entries');
    assert.notEqual(match[1], 'id-token',
      'verify job must not receive OIDC id-token permission');
    assert.equal(match[2], 'read',
      `verify job must not receive non-read permission for ${match[1]}`);
  }
}

function checkReleaseWorkflow(text) {
  assert.doesNotMatch(text, /workflow_dispatch/u, 'release workflow must be triggered by v* tags only');

  const workflow = parseReleaseWorkflow(text);
  checkReleaseTriggers(workflow.top.on);
  assert.equal(workflow.permissions.contents, 'read', 'top-level permissions must grant read-only contents');
  assert.equal(workflow.permissions['id-token'], undefined,
    'top-level permissions must not grant OIDC id-token permission');
  for (const [scope, value] of Object.entries(workflow.permissions)) {
    assert.doesNotMatch(value, /\bwrite\b/u,
      `top-level permission ${scope} must not be write; write scopes belong to the publish job only`);
  }

  const verify = workflow.jobs.verify;
  const publish = workflow.jobs.publish;
  assert.ok(verify, 'release workflow must define a verify job');
  assert.ok(publish, 'release workflow must define a publish job');

  checkVerifyPermissions(verify.properties.permissions);
  const publishPermissions = parseIndentedProperties(publish.properties.permissions?.lines ?? [], 6);
  assert.equal(publishPermissions.contents, 'write',
    'publish job must declare contents: write to create GitHub Releases');
  assert.equal(publishPermissions['id-token'], 'write',
    'publish job must declare id-token: write for npm Trusted Publishing');
  assert.equal(stripConditionExpression(publish.properties.needs?.inline ?? ''), 'verify',
    'publish job must depend on verify');
  assert.equal(publish.properties.if, undefined,
    'publish job must run after verify succeeds regardless of should_publish');
  assert.equal(stripConditionExpression(publish.properties.environment?.inline ?? ''), 'CI',
    'npm publish must keep the CI environment for trusted publishing');

  const verifyOutputs = parseIndentedProperties(verify.properties.outputs?.lines ?? [], 6);
  assert.match(verifyOutputs.should_publish ?? '',
    /^\$\{\{\s*steps\.[A-Za-z0-9_-]+\.outputs\.should_publish\s*\}\}$/u,
    'verify job must export the should_publish step output');

  for (const [jobName, job] of [['verify', verify], ['publish', publish]]) {
    const checkout = job.steps.find((step) => /actions\/checkout@/u.test(step.properties.uses ?? ''));
    assert.ok(checkout, `${jobName} job must check out the repository`);
    assert.match(checkout.lines.join('\n'), /fetch-depth:\s*0\b/u,
      `${jobName} checkout must fetch full history for ancestry checks`);
    const setupNode = job.steps.find((step) => /actions\/setup-node@/u.test(step.properties.uses ?? ''));
    assert.ok(setupNode, `${jobName} job must set up Node.js`);
    assert.match(setupNode.lines.join('\n'), /node-version:\s*['"]?22['"]?/u,
      `${jobName} job must keep Node 22`);
    const npmUpgrade = job.steps.find((step) => /npm install -g npm@latest/u.test(step.lines.join('\n')));
    assert.ok(npmUpgrade, `${jobName} job must upgrade npm for trusted publishing`);
  }

  const metaStep = verify.steps.find((step) => /git merge-base --is-ancestor/u.test(step.lines.join('\n')));
  assert.ok(metaStep, 'verify job must verify the tag commit is an ancestor of origin/main');
  const metaScript = metaStep.lines.join('\n');
  assert.match(metaScript, /git fetch[^\n]*origin[^\n]*main/u, 'release workflow must fetch origin/main');
  assert.match(metaScript, /git merge-base --is-ancestor "\$\{COMMIT_SHA\}" origin\/main/u,
    'release workflow must verify the tag commit is on origin/main');
  assert.match(metaScript, /origin\/main/u, 'release workflow must compare against origin/main');
  assert.match(metaScript, /git show "\$\{COMMIT_SHA\}:package\.json"/u,
    'release workflow must verify package.json at the tag commit');
  assert.match(metaScript, /git show origin\/main:package\.json/u,
    'release workflow must verify package.json on origin/main');
  assert.match(metaScript, /::error::/u, 'release workflow validation failures must emit ::error::');
  const versionComparisons = metaScript.match(/if \[ "\$[A-Za-z_][A-Za-z0-9_]*" != "\$RELEASE_VERSION" \]/gu) ?? [];
  assert.ok(versionComparisons.length >= 2,
    'verify must compare the tag and origin/main package versions against RELEASE_VERSION');

  const publishedStep = verify.steps.find((step) => /\bnpm view\b/u.test(step.lines.join('\n')));
  assert.ok(publishedStep, 'release workflow must query npm for an existing version');
  const publishedScript = publishedStep.lines.join('\n');
  assert.match(publishedScript,
    /if \[ "\$[A-Za-z_][A-Za-z0-9_]*" -eq 0 \][\s\S]*?echo "should_publish=false"/u,
    'an existing npm version must set should_publish=false');
  assert.match(publishedScript,
    /E404\|404 Not Found\|is not in this registry[\s\S]*?echo "should_publish=true"/u,
    'a missing npm version must set should_publish=true');

  const npmPublishStep = publish.steps.find((step) => /\bnpm publish\b/u.test(step.lines.join('\n')));
  assert.ok(npmPublishStep, 'publish job must publish to npm');
  assert.match(npmPublishStep.lines.join('\n'), /npm publish --provenance --access public/u,
    'release workflow must keep provenance publishing');
  assert.match(stripConditionExpression(npmPublishStep.properties.if ?? ''),
    /^needs\.verify\.outputs\.should_publish\s*==\s*(['"])true\1$/u,
    'npm publish must run only when should_publish == true');

  const releaseStep = publish.steps.find((step) => /\bgh release create\b/u.test(step.lines.join('\n')));
  assert.ok(releaseStep, 'publish job must create a GitHub Release');
  const releaseScript = releaseStep.lines.join('\n');
  assert.match(releaseScript, /gh release view "\$TAG_NAME"/u,
    'GitHub Release step must check whether the release already exists');
  assert.match(releaseScript, /gh release create "\$TAG_NAME" --verify-tag --generate-notes/u,
    'successful publishes must create a GitHub Release with generated notes');
  assert.match(releaseScript, /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/u,
    'gh release creation must use github.token');
  assert.match(releaseScript, /if gh release view "\$TAG_NAME"[\s\S]*?then[\s\S]*?exit 0/u,
    'an existing GitHub Release must be skipped successfully');
  const releaseCondition = stripConditionExpression(releaseStep.properties.if ?? '');
  assert.equal(releaseCondition,
    "success() && (steps.publish.outcome == 'success' || (steps.publish.outcome == 'skipped' && needs.verify.outputs.should_publish == 'false'))",
    'GitHub Release step must run only after success when publish succeeded or was intentionally skipped as already published');
}

test('npm pack --dry-run --json ships exactly the declared files and exports', () => {
  const report = readNpmPackDryRun();
  assert.equal(report.name, manifest.name);
  assert.equal(report.version, manifest.version);
  checkPackedPaths(manifest, report.files.map((file) => file.path));
});

test('npm pack JSON parser accepts npm 11 array and npm 12 keyed object reports', () => {
  const entry = { name: manifest.name, version: manifest.version, files: [{ path: 'package.json' }] };
  assert.deepEqual(parseNpmPackDryRunReport(JSON.stringify([entry])), entry);
  assert.deepEqual(parseNpmPackDryRunReport(JSON.stringify({ [manifest.name]: entry })), entry);
  assert.deepEqual(parseNpmPackDryRunReport(`notice before\n${JSON.stringify({ [manifest.name]: entry })}\n`), entry);
  assert.throws(() => parseNpmPackDryRunReport('[]'), /exactly one package/u);
  assert.throws(() => parseNpmPackDryRunReport(JSON.stringify([entry, entry])), /exactly one package/u);
  assert.throws(() => parseNpmPackDryRunReport(JSON.stringify({ [manifest.name]: { files: 'nope' } })),
    /exactly one package/u);
});

test('client bundle route string stays in sync with Host PIN_ROUTE_PATH', () => {
  checkPinRouteSync(clientText);
});

test('release workflow stays tag-only, verifies tag/main/npm state and publishes with provenance', () => {
  const releaseWorkflowText = readFileSync(join(pkgDir, '.github', 'workflows', 'release.yml'), 'utf8');
  checkReleaseWorkflow(releaseWorkflowText);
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
  assert.throws(() => checkManifest({ ...manifest, dsh: { ...manifest.dsh, client: { ...manifest.dsh.client, immediately: true } } }),
    /immediately/u);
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
  assert.throws(() => checkReadme(readmeText.replaceAll('non-negative finite', 'finite'), 'en'),
    /non-negative finite/u);
  assert.throws(() => checkReadme(readmeZhText.replaceAll('非负有限数字', '有限数字'), 'zh'),
    /zh README must document non-negative finite activity time/u);
  assert.throws(() => checkPinRouteSync(clientText.replace("var PIN_ROUTE = 'api/workspace-recency.pins';",
    "var PIN_ROUTE = 'api/other';")), /PIN_ROUTE/u);
  assert.throws(() => checkPackedPaths(manifest,
    declaredPackageFiles(manifest).filter((file) => file !== 'lib/client.js')),
  /files declared/u);
  const withTestFiles = { ...manifest, files: [...manifest.files, 'test'] };
  assert.throws(() => checkPackedPaths(withTestFiles, declaredPackageFiles(withTestFiles)),
    /pack must not include test\//u);
  assert.throws(() => checkPackedPaths({
    ...manifest,
    exports: { ...manifest.exports, './missing': './lib/missing.js' },
  }, declaredPackageFiles(manifest)), /lib\/missing\.js/u);
  const releaseWorkflowText = readFileSync(join(pkgDir, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.throws(() => checkReleaseWorkflow(`${releaseWorkflowText}\n  workflow_dispatch:\n`),
    /workflow_dispatch|v\* tags only/u);
  assert.throws(() => checkReleaseWorkflow(releaseWorkflowText.replace(
    /on:\r?\n  push:/u,
    'on:\n  pull_request:\n  push:',
  )), /v\* tags only/u);
  assert.throws(() => checkReleaseWorkflow(releaseWorkflowText.replace(
    /  push:\r?\n    tags:/u,
    '  push:\n    branches:\n      - main\n    tags:',
  )), /v\* tags only/u);
  assert.throws(() => checkReleaseWorkflow(releaseWorkflowText.replace(
    "if: needs.verify.outputs.should_publish == 'true'",
    "if: needs.verify.outputs.should_publish != 'true'",
  )), /should_publish == true/u);
  assert.throws(() => checkReleaseWorkflow(releaseWorkflowText.replace(
    /echo "should_publish=false" >> "\$GITHUB_OUTPUT"/u,
    'echo "should_publish=true" >> "$GITHUB_OUTPUT"',
  )), /should_publish=false/u);
  assert.throws(() => checkReleaseWorkflow(releaseWorkflowText.replace(
    /permissions:\r?\n  contents: read/u,
    'permissions:\n  contents: write\n  id-token: write',
  )), /top-level permission|id-token/u);
  assert.throws(() => checkReleaseWorkflow(releaseWorkflowText.replace(
    /  verify:\r?\n    name: Verify release/u,
    '  verify:\n    name: Verify release\n    permissions:\n      contents: write\n      id-token: write',
  )), /verify job must not receive/u);
  assert.throws(() => checkReleaseWorkflow(releaseWorkflowText.replace(
    /  verify:\r?\n    name: Verify release/u,
    '  verify:\n    name: Verify release\n    permissions: write-all',
  )), /verify job must not receive/u);
  assert.doesNotThrow(() => checkReleaseWorkflow(releaseWorkflowText.replace(
    /  verify:\r?\n    name: Verify release/u,
    '  verify:\n    name: Verify release\n    permissions:\n      contents: read',
  )));
  assert.throws(() => checkReleaseWorkflow(releaseWorkflowText.replace(
    /  publish:\r?\n    name: Publish to npm\r?\n    needs: verify/u,
    "  publish:\n    name: Publish to npm\n    needs: verify\n    if: needs.verify.outputs.should_publish == 'true'",
  )), /publish job must run after verify succeeds/u);
  const replaceReleaseCondition = (condition) => {
    let replaced = false;
    const mutated = releaseWorkflowText.replace(
      /^([ \t]*if:).*steps\.publish\.outcome[^\r\n]*$/mu,
      (_line, prefix) => { replaced = true; return `${prefix} ${condition}`; },
    );
    assert.equal(replaced, true, 'mutation must target the GitHub Release step condition');
    return mutated;
  };
  assert.throws(() => checkReleaseWorkflow(replaceReleaseCondition(
    "${{ !cancelled() && steps.publish.outcome != 'failure' }}",
  )), /GitHub Release step/u);
  assert.throws(() => checkReleaseWorkflow(replaceReleaseCondition(
    '${{ always() }}',
  )), /GitHub Release step/u);
  assert.throws(() => checkReleaseWorkflow(replaceReleaseCondition(
    "steps.publish.outcome == 'success'",
  )), /GitHub Release step/u);
  assert.doesNotThrow(() => checkReleaseWorkflow(replaceReleaseCondition(
    "${{ success() && (steps.publish.outcome == 'success' || (steps.publish.outcome == 'skipped' && needs.verify.outputs.should_publish == 'false')) }}",
  )));
});

test('detail page length guard normalizes CRLF and DETAIL.md fits under either line ending', () => {
  const detailEn = readFileSync(join(pkgDir, localeEn.meta.detail), 'utf8');
  const normalizedEn = detailEn.replace(/\r\n/g, '\n');
  const crlfEn = normalizedEn.replace(/\n/g, '\r\n');
  assert.notEqual(crlfEn.length, normalizedEn.length);
  assert.ok(crlfEn.length <= 1500, 'en DETAIL.md must fit one screen even with CRLF line endings');
  assert.doesNotThrow(() => checkDetailContent(crlfEn, localeEn, 'en'));

  const paddedEn = normalizedEn + 'a'.repeat(1500 - normalizedEn.length);
  const paddedCrlfEn = paddedEn.replace(/\n/g, '\r\n');
  assert.ok(paddedCrlfEn.length > 1500, 'raw padded CRLF text exceeds the limit before normalization');
  assert.doesNotThrow(() => checkDetailContent(paddedCrlfEn, localeEn, 'en'),
    'length check must normalize CRLF before measuring');
  assert.throws(() => checkDetailContent(
    normalizedEn + 'a'.repeat(1501 - normalizedEn.length), localeEn, 'en',
  ), /fit one screen/u);

  const detailZh = readFileSync(join(pkgDir, localeZh.meta.detail), 'utf8');
  const normalizedZh = detailZh.replace(/\r\n/g, '\n');
  const crlfZh = normalizedZh.replace(/\n/g, '\r\n');
  assert.ok(crlfZh.length <= 1500, 'zh DETAIL page must fit one screen even with CRLF line endings');
  assert.doesNotThrow(() => checkDetailContent(crlfZh, localeZh, 'zh'));
});
