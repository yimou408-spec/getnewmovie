import test from 'node:test';
import assert from 'node:assert/strict';
import { extractDoubanUser, parseImport, parseDoubanFeed, parseDoubanCollection } from '../lib/douban.ts';

test('accepts a real Douban user URL or ID, rejects lookalikes and URL credentials', () => {
  assert.equal(extractDoubanUser('123456789'), '123456789');
  assert.equal(extractDoubanUser('https://www.douban.com/people/123456789/'), '123456789');
  assert.equal(extractDoubanUser('https://movie.douban.com/people/demo-user/collect?start=15'), 'demo-user');
  for (const input of ['https://douban.com.evil.test/people/123/', 'https://evil.test/people/123/', 'https://www.douban.com@evil.test/people/123/', 'https://evil.test@www.douban.com/people/123/', '//evil.test/people/123/', 'https://www.douban.com/people/../123/', 'https://www.douban.com:8080/people/123/', 'javascript:alert(1)', '../123']) {
    assert.equal(extractDoubanUser(input), null, input);
  }
});

test('CSV supports quotes, commas, quoted newlines, BOM and empty ratings', () => {
  const input = '\ufefftitle,url,rating,status,comment\r\n"甲,乙",https://movie.douban.com/subject/123/,5,看过,"第一行\n第二行说""好"""\r\n无评分,,,想看,\r\n';
  const { records } = parseImport(input, 'douban.csv');
  assert.equal(records.length, 2);
  assert.equal(records[0].title, '甲,乙');
  assert.equal(records[0].externalId, '123');
  assert.equal(records[0].rating, 5);
  assert.equal(records[0].comment, '第一行\n第二行说"好"');
  assert.equal(records[1].rating, null);
  assert.equal(records[1].status, 'wish');
});

test('malformed CSV fails rather than silently changing column alignment', () => {
  assert.throws(() => parseImport('title,status\n"broken,seen', 'x.csv'), /引号|CSV/);
  assert.throws(() => parseImport('title,status\n"甲"x,seen', 'x.csv'), /引号|CSV/);
});

test('actual Nade JSON uses stars before its 10-point rating and filters other categories', () => {
  const { records } = parseImport(JSON.stringify({ exportedAt: '2026-12-12', userId: '123456789', records: [
    { category: 'movie', status: 'collect', subjectId: '123', title: '甲', originalTitle: 'A', stars: 4, rating: 8, info: '2020 / 美国 / 剧情', markedAt: '2026-12-01', comment: '好看' },
    { category: 'movie', status: 'wish', subjectId: '124', title: '乙', stars: null, rating: null },
    { category: 'book', status: 'collect', subjectId: '125', title: '书', stars: 5, rating: 10 }
  ] }), 'nade.json');
  assert.equal(records.length, 2);
  assert.equal(records[0].rating, 4);
  assert.equal(records[0].originalTitle, 'A');
  assert.equal(records[0].year, 2020);
  assert.equal(records[0].date, '2026-12-01');
  assert.equal(records[1].rating, null);
});

test('Nade Chinese CSV handles personal 10-point score and preserves blank stars', () => {
  const input = '状态,豆瓣条目ID,片名,原名/别名,我的评分(10分),星级,标记日期,影片信息\n看过,123,甲,A,8,4,2026-12-01,2019 / 美国\n看过,124,乙,B,,,2026-12-02,2021 / 英国';
  const { records } = parseImport(input, 'nade.csv');
  assert.equal(records[0].rating, 4);
  assert.equal(records[0].year, 2019);
  assert.equal(records[1].rating, null);
  assert.equal(parseImport('片名,我的评分(10分)\n丙,10', 'x.csv').records[0].rating, 5);
});

test('public scores and numeric averages never become a personal rating', () => {
  const { records } = parseImport(JSON.stringify([
    { title: '甲', status: 'seen', doubanRating: 4.5, '豆瓣评分': 4, average: 5 },
    { title: '乙', status: 'seen', rating: { max: 10, average: '4.0' } },
    { title: '丙', status: 'seen', rating: 8.8 },
    { title: '丁', status: 'seen', personalRating: 3 },
    { title: '没有个人标记上下文的公众条目', rating: 5 }
  ]));
  assert.deepEqual(records.map(r => r.rating), [null, null, null, 3, null]);
});

test('plain text defaults to seen, reads years and star marks without collapsing remakes', () => {
  const { records } = parseImport('1. 相同片名（1999） ★★★★\n2. 相同片名 (2020) ⭐⭐⭐\n想看：另一部电影（2023）\n空评分电影\n相邻星级电影（2022）⭐⭐⭐⭐⭐');
  assert.equal(records.length, 5);
  assert.deepEqual(records.slice(0, 2).map(r => [r.title, r.year, r.rating]), [['相同片名', 1999, 4], ['相同片名', 2020, 3]]);
  assert.equal(records[2].status, 'wish');
  assert.equal(records[3].status, 'seen');
  assert.equal(records[3].rating, null);
  assert.equal(records[4].title, '相邻星级电影');
  assert.equal(records[4].rating, 5);
});

test('RSS includes only movie subject links and known viewing actions', () => {
  const xml = `<?xml version="1.0"?><rss><channel>
  <item><title>看过甲 &amp; 乙</title><link>http://movie.douban.com/subject/123/</link><pubDate>Fri, 11 Dec 2026 18:00:00 GMT</pubDate><description><![CDATA[<p>推荐: 力荐</p><p>备注: 真实短评</p>]]></description></item>
  <item><title>想看丙</title><link>https://movie.douban.com/subject/124/</link><description>豆瓣评分: 9.0</description></item>
  <item><title>读过书</title><link>https://book.douban.com/subject/125/</link></item>
  <item><title>听过音乐</title><link>https://music.douban.com/subject/126/</link></item>
  <item><title>看过伪造</title><link>https://movie.douban.com.evil.test/subject/127/</link></item>
  </channel></rss>`;
  const records = parseDoubanFeed(xml);
  assert.equal(records.length, 2);
  assert.equal(records[0].title, '甲 & 乙');
  assert.equal(records[0].rating, 5);
  assert.equal(records[0].comment, '真实短评');
  assert.equal(records[0].date, '2026-12-12');
  assert.equal(records[1].status, 'wish');
  assert.equal(records[1].rating, null);
  assert.equal(records[0].source, 'douban-public');
  const imported = parseImport(xml, 'history.xml');
  assert.equal(imported.records[0].source, 'douban-import');
  assert.ok(imported.warnings.some(x => /近期/.test(x)));
});

test('valid empty RSS is different from a login or verification response', () => {
  assert.deepEqual(parseDoubanFeed('<rss><channel></channel></rss>'), []);
  assert.throws(() => parseDoubanFeed('<html><title>安全验证</title><input name="captcha"></html>'), /验证|RSS/);
  assert.throws(() => parseDoubanFeed('<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss/>'), /格式|实体|DOCTYPE/);
});

test('HTML collection reads title links, personal stars outside date, comments and type', () => {
  const html = `<html><h1>我看过的电影</h1><div class="grid-view">
  <div class="item"><div class="pic"><a href="https://movie.douban.com/subject/123/"><img alt="甲" /></a></div><div class="info"><ul><li class="title"><a href="https://movie.douban.com/subject/123/"><em>甲 / The A</em></a></li><li class="intro">2020 / 英国 / 剧情</li><li><span class="rating4-t"></span><span class="date">2026-12-01</span></li><li><span class="comment">第一行<br>第二行 &amp; 好</span></li></ul></div></div>
  <div class="item"><li class="title"><a href="https://movie.douban.com/subject/124/">乙</a></li><span class="rating_num">9.8</span></div>
  </div></html>`;
  const records = parseDoubanCollection(html, 'seen');
  assert.equal(records.length, 2);
  assert.equal(records[0].title, '甲');
  assert.equal(records[0].originalTitle, 'The A');
  assert.equal(records[0].rating, 4);
  assert.equal(records[0].year, 2020);
  assert.equal(records[0].date, '2026-12-01');
  assert.equal(records[0].comment, '第一行\n第二行 & 好');
  assert.equal(records[1].rating, null);
});

test('HTML login and verification pages fail without producing fake movie titles', () => {
  assert.throws(() => parseDoubanCollection('<html><title>登录豆瓣</title><form><input type="password"></form></html>', 'seen'), /登录|验证/);
  assert.throws(() => parseImport('<html><title>安全验证</title>请输入验证码</html>', 'export.html'), /验证/);
  assert.throws(() => parseImport('<html><h1>不是收藏页</h1></html>', 'export.html'), /格式|片单|记录/);
});

test('HTML script contents are ignored and no scripts execute', () => {
  const html = '<html><script>throw new Error("never");</script><div class="grid-view"><div class="item"><li class="title"><a href="https://movie.douban.com/subject/123/">安全电影</a></li><span class="comment">你好<script>alert(1)</script></span></div></div></html>';
  const records = parseDoubanCollection(html, 'wish');
  assert.equal(records[0].comment, '你好');
  assert.equal(records[0].status, 'wish');
});

test('unknown status is flagged and not silently treated as already watched', () => {
  const result = parseImport('title,status,rating\n甲,unrecognized,5\n乙,wish,4', 'x.csv');
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].title, '乙');
  assert.ok(result.warnings.some(x => /状态/.test(x)));
});

test('invalid JSON, unrecognized structured rows and empty inputs fail clearly', () => {
  assert.throws(() => parseImport('{broken', 'x.json'), /JSON/);
  assert.throws(() => parseImport('[{"average":9.0}]', 'x.json'), /片名|记录/);
  assert.throws(() => parseImport('   '), /为空/);
  assert.throws(() => parseImport('电影\u0000隐藏'), /控制字符/);
});
