// semver 子集：解析 / 比较 / 区间脱糖 / 预发布规则 / 三值判定。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVersion, formatVersion, compareVersions, parseRange, formatRange, testVersion, satisfies, compareIdentifiers,
} from '../src/index.mjs';

const v = (s) => {
  const p = parseVersion(s);
  assert.equal(p.ok, true, `应当能解析 ${s}`);
  return p.version;
};

test('semver：parseVersion 接受合法版本并规范化 v 前缀与 build 元数据', () => {
  const p = parseVersion('v1.2.3+build.5');
  assert.equal(p.ok, true);
  assert.equal(formatVersion(p.version), '1.2.3');
  assert.deepEqual(p.version.prerelease, []);
  assert.deepEqual(p.version.build, ['build', '5']);
});

test('semver：parseVersion 拒绝非法版本并返回 ok:false（不抛异常）', () => {
  for (const bad of ['1.2', 'latest', '01.2.3', '1.02.3', '1.2.3-01', '1.2.3.4', '', '=1.2.3', '1.2.3-', '1.2.3+', '1.2.3-a..b', 42, null]) {
    const p = parseVersion(bad);
    assert.equal(p.ok, false, `应当拒绝 ${JSON.stringify(bad)}`);
    assert.equal(typeof p.reason, 'string');
  }
});

test('semver：compareVersions 按 semver §11 排序（预发布优先级链）', () => {
  const chain = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0'];
  for (let i = 0; i < chain.length - 1; i += 1) {
    assert.equal(compareVersions(v(chain[i]), v(chain[i + 1])), -1, `${chain[i]} < ${chain[i + 1]}`);
    assert.equal(compareVersions(v(chain[i + 1]), v(chain[i])), 1);
  }
});

test('semver：build 元数据不参与比较', () => {
  assert.equal(compareVersions(v('1.2.3+a'), v('1.2.3+b')), 0);
  assert.equal(compareVersions(v('1.2.3-alpha+001'), v('1.2.3-alpha+002')), 0);
});

test('semver：数字预发布标识符按数值比较（beta.2 < beta.11）', () => {
  assert.equal(compareVersions(v('1.0.0-beta.2'), v('1.0.0-beta.11')), -1);
  assert.equal(compareVersions(v('1.0.0-beta.10'), v('1.0.0-beta.9')), 1);
});

test('semver：数字标识符永远低于字母标识符（1.0.0-1 < 1.0.0-alpha）', () => {
  assert.equal(compareVersions(v('1.0.0-1'), v('1.0.0-alpha')), -1);
  assert.equal(compareVersions(v('1.0.0-alpha'), v('1.0.0-1')), 1);
});

test('semver：脱字符区间 ^1.2.3 等价于 >=1.2.3 <2.0.0-0', () => {
  assert.equal(formatRange(parseRange('^1.2.3')), '>=1.2.3 <2.0.0-0');
});

test('semver：脱字符 0.x 收紧（^0.2.3 / ^0.0.3 / ^0.0.0）', () => {
  assert.equal(formatRange(parseRange('^0.2.3')), '>=0.2.3 <0.3.0-0');
  assert.equal(formatRange(parseRange('^0.0.3')), '>=0.0.3 <0.0.4-0');
  assert.equal(formatRange(parseRange('^0.0.0')), '>=0.0.0 <0.0.1-0');
});

test('semver：波浪号区间 ~1.2.3 / ~1.2 / ~1', () => {
  assert.equal(formatRange(parseRange('~1.2.3')), '>=1.2.3 <1.3.0-0');
  assert.equal(formatRange(parseRange('~1.2')), '>=1.2.0 <1.3.0-0');
  assert.equal(formatRange(parseRange('~1')), '>=1.0.0 <2.0.0-0');
});

test('semver：部分版本与通配（1.2 / 1 / * / x）', () => {
  assert.equal(formatRange(parseRange('1.2')), '>=1.2.0 <1.3.0-0');
  assert.equal(formatRange(parseRange('1')), '>=1.0.0 <2.0.0-0');
  assert.equal(formatRange(parseRange('*')), '*');
  assert.equal(formatRange(parseRange('x')), '*');
});

test('semver：部分版本上的比较运算符（>1.2 / <=1.2 / <1.2 / >=1）', () => {
  assert.equal(formatRange(parseRange('>1.2')), '>=1.3.0');
  assert.equal(formatRange(parseRange('<=1.2')), '<1.3.0-0');
  assert.equal(formatRange(parseRange('<1.2')), '<1.2.0-0');
  assert.equal(formatRange(parseRange('>=1')), '>=1.0.0');
});

test('semver：连字符区间 1.2.3 - 2.3.4 与部分版本端点', () => {
  assert.equal(formatRange(parseRange('1.2.3 - 2.3.4')), '>=1.2.3 <=2.3.4');
  assert.equal(formatRange(parseRange('1.2 - 2.3')), '>=1.2.0 <2.4.0-0');
  assert.equal(formatRange(parseRange('1.2.3 - 2')), '>=1.2.3 <3.0.0-0');
  assert.equal(satisfies('2.3.4', '1.2.3 - 2.3.4'), true);
  assert.equal(satisfies('2.3.5', '1.2.3 - 2.3.4'), false);
});

test('semver：|| 是并集、空格是交集', () => {
  assert.equal(satisfies('1.5.0', '^1.0.0 || ^2.0.0'), true);
  assert.equal(satisfies('2.5.0', '^1.0.0 || ^2.0.0'), true);
  assert.equal(satisfies('3.0.0', '^1.0.0 || ^2.0.0'), false);
  assert.equal(satisfies('1.5.0', '>=1.0.0 <1.4.0'), false);
  assert.equal(satisfies('1.3.9', '>=1.0.0 <1.4.0'), true);
});

test('semver：预发布默认排除，并给出 prerelease-excluded 原因', () => {
  const r = testVersion(v('1.2.0-beta.1'), parseRange('^1.0.0'));
  assert.equal(r.matched, false);
  assert.equal(r.reason, 'prerelease-excluded');
  // 数值上确实在 [1.0.0, 2.0.0-0) 内：比较器全部通过，只是被预发布规则挡掉
  assert.equal(compareVersions(v('1.2.0-beta.1'), v('1.0.0')), 1);
  assert.equal(compareVersions(v('1.2.0-beta.1'), v('2.0.0-0')), -1);
});

test('semver：区间里显式声明同版本的预发布比较器时才放行预发布', () => {
  assert.equal(satisfies('1.2.3-beta.4', '^1.2.3-beta.2'), true);
  assert.equal(satisfies('1.2.3-beta.1', '^1.2.3-beta.2'), false);
  assert.equal(satisfies('1.2.4-beta.1', '^1.2.3-beta.2'), false);
  const r = testVersion(v('1.2.0-beta.1'), parseRange('>=1.2.0-alpha <2.0.0'));
  assert.equal(r.matched, true);
});

test('semver：上界带 -0 挡住下一个主版本的预发布（2.0.0-alpha 不落入 ^1.2.3）', () => {
  const r = testVersion(v('2.0.0-alpha'), parseRange('^1.2.3'));
  assert.equal(r.matched, false);
  assert.equal(r.reason, 'outside');
});

test('semver：无法解析的区间返回 ok:false 并带原因（不抛异常）', () => {
  for (const bad of ['1.2.3.4', '>=', '^^1.2.3', 'not-a-range', '1.2.3 -', '>=01.2.3', '1.2.3-01', 'workspace:*', '>=1.0.0 ||']) {
    if (bad === '>=1.0.0 ||') {
      // 尾随 || 在 npm 里等价于 `>=1.0.0 || *`（合法）；这里确认我们与 npm 同语义而不是当成语法错
      assert.equal(parseRange(bad).ok, true);
      continue;
    }
    const p = parseRange(bad);
    assert.equal(p.ok, false, `应当拒绝区间 ${JSON.stringify(bad)}`);
    assert.equal(typeof p.reason, 'string');
  }
  assert.equal(parseRange(123).ok, false);
});

test('semver：testVersion 三值（ok / prerelease-excluded / outside）', () => {
  assert.deepEqual(testVersion(v('1.5.0'), parseRange('^1.0.0')), { matched: true, reason: 'ok' });
  assert.deepEqual(testVersion(v('1.2.0-beta.1'), parseRange('^1.0.0')), { matched: false, reason: 'prerelease-excluded' });
  assert.deepEqual(testVersion(v('3.0.0'), parseRange('^1.0.0')), { matched: false, reason: 'outside' });
});

test('semver：formatRange 展示脱糖后的比较器集合（含并集）', () => {
  assert.equal(formatRange(parseRange('^1.2.3 || 2.x')), '>=1.2.3 <2.0.0-0 || >=2.0.0 <3.0.0-0');
});

test('semver：satisfies 对不可解析输入返回 false（不抛异常）', () => {
  assert.equal(satisfies('not-a-version', '^1.0.0'), false);
  assert.equal(satisfies('1.0.0', 'not-a-range'), false);
  assert.equal(satisfies(undefined, '^1.0.0'), false);
});

test('semver：compareIdentifiers 数字段与字母段的比较规则', () => {
  assert.equal(compareIdentifiers('2', '11'), -1);
  assert.equal(compareIdentifiers('11', '2'), 1);
  assert.equal(compareIdentifiers('1', 'alpha'), -1);
  assert.equal(compareIdentifiers('alpha', '1'), 1);
  assert.equal(compareIdentifiers('alpha', 'beta'), -1);
  assert.equal(compareIdentifiers('beta', 'beta'), 0);
});

test('semver：空区间与通配区间匹配任何正式版本，但不放行预发布', () => {
  assert.equal(satisfies('1.0.0', ''), true);
  assert.equal(satisfies('1.0.0', '*'), true);
  assert.equal(satisfies('0.0.1', '*'), true);
  assert.equal(satisfies('1.0.0-alpha', '*'), false);
});
