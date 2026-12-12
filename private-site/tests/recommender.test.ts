import test from 'node:test';
import assert from 'node:assert/strict';
import type { Movie, Profile } from '../lib/recommender';
// A runtime URL supports Node strip-types without changing the site's tsconfig.
const { rankMovies, explainProfile } = await import(
  new URL('../lib/recommender.ts', import.meta.url).href
) as typeof import('../lib/recommender');

function film(id: string, tags: string[] = [], overrides: Partial<Movie> = {}): Movie {
  return {
    id, title: id, year: 2020, runtime: 110, genres: ['剧情'], tags, mood: [],
    hook: '合成测试条目', tradeoff: '合成测试条目',
    sourceUrl: `https://example.com/test-film/${id}`, sourceStatus: 'synthetic',
    ...overrides,
  };
}

test('unrated seen removes the film without learning that it was liked', () => {
  const catalogue = [film('seen', ['扑克']), film('poker', ['扑克']), film('space', ['科幻'])];
  const profile: Profile = { feedback: [{ movieId: 'seen', status: 'seen' }] };
  assert.ok(!rankMovies(catalogue, profile, {}).some(row => row.movie.id === 'seen'));
  assert.deepEqual(explainProfile(catalogue, profile), {
    ratedCount: 0, wishCount: 0, seenCount: 1, topTags: [],
  });
});

test('4–5 stars learn positively, 1–2 negatively, and 3 stars remain neutral', () => {
  const catalogue = [film('rated', ['扑克']), film('poker', ['扑克']), film('space', ['科幻'])];
  const score = (rating: number) => rankMovies(catalogue, {
    feedback: [{ movieId: 'rated', status: 'seen', rating }],
  }, {}).find(row => row.movie.id === 'poker')!.score;
  assert.ok(score(5) > score(4));
  assert.ok(score(4) > score(3));
  assert.ok(score(3) > score(2));
  assert.ok(score(2) > score(1));
  assert.deepEqual(explainProfile(catalogue, {
    feedback: [{ movieId: 'rated', status: 'seen', rating: 3 }],
  }).topTags, []);
});

test('wish and nope are weaker than explicit star ratings; nope also hides its own title', () => {
  const catalogue = [film('rated', ['扑克']), film('poker', ['扑克']), film('space', ['科幻'])];
  const result = (status: 'seen' | 'wish' | 'nope', rating?: number) => rankMovies(catalogue, {
    feedback: [{ movieId: 'rated', status, rating }],
  }, {});
  const value = (rows: ReturnType<typeof result>) => rows.find(row => row.movie.id === 'poker')!.score;
  assert.ok(value(result('seen', 5)) > value(result('wish')));
  assert.ok(value(result('wish')) > value(result('seen', 3)));
  assert.ok(value(result('nope')) < value(result('seen', 3)));
  assert.ok(value(result('nope')) > value(result('seen', 1)));
  assert.ok(!result('nope').some(row => row.movie.id === 'rated'));
});

test('temporary skip changes eligibility without becoming negative preference evidence', () => {
  const catalogue = [film('skip', ['扑克']), film('poker', ['扑克']), film('space', ['科幻'])];
  const profile: Profile = { feedback: [], sessionSkipped: ['skip'] };
  const result = rankMovies(catalogue, profile, {});
  assert.ok(!result.some(row => row.movie.id === 'skip'));
  assert.deepEqual(explainProfile(catalogue, profile).topTags, []);
  assert.equal(result[0].movie.id, 'poker');
});

test('runtime, excluded tags and seen are hard filters; unknown runtime cannot satisfy a limit', () => {
  const catalogue = [
    film('short', ['历史'], { runtime: 90 }),
    film('long', ['历史'], { runtime: 160 }),
    film('unknown', ['历史'], { runtime: null }),
    film('horror', [], { runtime: 80, genres: ['恐怖'] }),
    film('seen', [], { runtime: 80 }),
  ];
  const result = rankMovies(catalogue, {
    feedback: [{ movieId: 'seen', status: 'seen', rating: 5 }],
  }, { maxMinutes: 100, excludeTags: ['恐怖'] });
  assert.deepEqual(result.map(row => row.movie.id), ['short']);
  assert.deepEqual(rankMovies(catalogue, { feedback: [] }, { maxMinutes: 0 }), []);
});

test('explicit current mood wins over historical taste and a conflicting query mood', () => {
  const catalogue = [
    film('rated', ['紧张', '惊悚'], { mood: ['紧张'] }),
    film('thriller', ['紧张', '惊悚'], { mood: ['紧张'] }),
    film('comedy', ['幽默'], { mood: ['轻松'], genres: ['喜剧'] }),
  ];
  const result = rankMovies(catalogue, {
    feedback: [{ movieId: 'rated', status: 'seen', rating: 5 }],
  }, { mood: '轻松', query: '紧张刺激' });
  assert.equal(result[0].movie.id, 'comedy');
  assert.ok(result[0].reasons.some(reason => reason.includes('这次') && reason.includes('轻松')));
});

test('Chinese keyword requests are explainable and recognized negative clauses exclude topics', () => {
  const catalogue = [
    film('love', ['爱情'], { genres: ['爱情'] }),
    film('history', ['历史'], { genres: ['历史'] }),
    film('horror', ['恐怖'], { genres: ['恐怖'] }),
  ];
  const result = rankMovies(catalogue, { feedback: [] }, { query: '不要恐怖和爱情，想看历史' });
  assert.deepEqual(result.map(row => row.movie.id), ['history']);
  assert.ok(result[0].reasons.some(reason => reason.includes('历史')));
});

test('seeds stay weak and decrease as explicit ratings accumulate', () => {
  const catalogue = [film('train', ['科幻']), film('poker', ['扑克']), film('space', ['科幻'])];
  const initial: Profile = { feedback: [], seedTags: ['扑克'] };
  const learned: Profile = {
    seedTags: ['扑克'], feedback: [{ movieId: 'train', status: 'seen', rating: 5 }],
  };
  assert.equal(rankMovies(catalogue, learned, {})[0].movie.id, 'space');
  const seedWeight = (profile: Profile) => explainProfile(catalogue, profile).topTags.find(tag => tag.name === '扑克')!.weight;
  assert.ok(seedWeight(learned) < seedWeight(initial));
});

test('repeated identical metadata cannot amplify a film or a learned feature', () => {
  const catalogue = [film('train', ['扑克']), film('a', ['扑克']), film('b', ['历史'])];
  const repeated = catalogue.map(movie => ({
    ...movie, tags: [...movie.tags, ...movie.tags, ...movie.tags],
    genres: [...movie.genres, ...movie.genres],
  }));
  const profile: Profile = { feedback: [{ movieId: 'train', status: 'seen', rating: 5 }] };
  assert.deepEqual(rankMovies(catalogue, profile, {}), rankMovies(repeated, profile, {}).map((row) => ({
    ...row, movie: catalogue.find(movie => movie.id === row.movie.id)!,
  })));
  assert.deepEqual(explainProfile(catalogue, profile), explainProfile(repeated, profile));
});

test('reranking introduces genre and director variety without relaxing constraints', () => {
  const catalogue = [
    film('a', [], { director: '导演甲', genres: ['喜剧'] }),
    film('b', [], { director: '导演甲', genres: ['喜剧'] }),
    film('c', [], { director: '导演乙', genres: ['科幻'] }),
  ];
  assert.deepEqual(rankMovies(catalogue, { feedback: [] }, {}).map(row => row.movie.id), ['a', 'c', 'b']);
});

test('approximately one in five slots explores unfamiliar eligible topics', () => {
  const catalogue = [film('train', ['推理'], { genres: ['悬疑'] })];
  for (let i = 0; i < 20; i++) catalogue.push(film(`familiar-${i}`, ['推理'], { genres: ['悬疑'] }));
  for (let i = 0; i < 8; i++) catalogue.push(film(`new-${i}`, [`题材${i}`], { genres: [`类型${i}`], runtime: 90 }));
  catalogue.push(film('too-long', ['陌生'], { runtime: 300 }));
  const profile: Profile = { feedback: [{ movieId: 'train', status: 'seen', rating: 5 }] };
  const result = rankMovies(catalogue, profile, { maxMinutes: 120 }, 20);
  assert.equal(result.length, 20);
  assert.equal(result.filter(row => row.exploration).length, 4);
  assert.ok(result.filter(row => row.exploration).every(row => row.movie.id.startsWith('new-')));
  assert.ok(!result.some(row => row.movie.id === 'too-long'));
});

test('single-card calls can explore after four interactions instead of always returning the top familiar film', () => {
  const catalogue = [
    ...Array.from({ length: 4 }, (_, index) => film(`train-${index}`, ['扑克'])),
    film('familiar', ['扑克']), film('new', ['科幻'], { genres: ['科幻'] }),
  ];
  const profile: Profile = { feedback: Array.from({ length: 4 }, (_, index) => ({
    movieId: `train-${index}`, status: 'seen' as const, rating: 5,
  })) };
  assert.equal(rankMovies(catalogue, profile, {}, 1)[0].exploration, true);
});

test('latest dated feedback wins, and stale star fields on a wish are not treated as ratings', () => {
  const catalogue = [film('item', ['历史'])];
  const profile: Profile = { feedback: [
    { movieId: 'item', status: 'seen', rating: 5, updatedAt: '2020-01-01T00:00:00Z' },
    { movieId: 'item', status: 'wish', rating: 5, updatedAt: '2022-01-01T00:00:00Z' },
    { movieId: 'item', status: 'seen', rating: 1, updatedAt: '2021-01-01T00:00:00Z' },
  ] };
  const summary = explainProfile(catalogue, profile);
  assert.equal(summary.seenCount, 0);
  assert.equal(summary.wishCount, 1);
  assert.equal(summary.ratedCount, 0);
  assert.equal(rankMovies(catalogue, profile, {}).length, 1);
});

test('unknown catalogue identities contribute counts but no fabricated taste features', () => {
  const summary = explainProfile([film('known', ['历史'])], {
    feedback: [{ movieId: 'not-in-catalogue', status: 'seen', rating: 5 }],
  });
  assert.equal(summary.ratedCount, 1);
  assert.deepEqual(summary.topTags, []);
});

test('results are deterministic, inputs remain unchanged, and ranking scores are finite numbers', () => {
  const catalogue = [film('a', ['历史']), film('b', ['科幻'])];
  const profile: Profile = { feedback: [], seedTags: ['历史'] };
  const snapshot = structuredClone({ catalogue, profile });
  const first = rankMovies(catalogue, profile, { query: '这一句不在词典里' });
  assert.deepEqual(first, rankMovies(catalogue, profile, { query: '这一句不在词典里' }));
  assert.deepEqual({ catalogue, profile }, snapshot);
  assert.ok(first.every(row => Number.isFinite(row.score)));
  assert.deepEqual(rankMovies(catalogue, profile, {}, 0), []);
});

test('a generic-only metadata entry cannot beat multiple specifically matching rated neighbours', () => {
  const catalogue = [film('generic', [], { genres: ['剧情'] }),
    film('specific', ['运动', '赛车', '竞技'], { genres: ['剧情', '运动'] })];
  const feedback: Profile['feedback'] = [];
  for (let i = 0; i < 38; i++) {
    catalogue.push(film(`other-${i}`, [`不同领域${i}`]));
    feedback.push({ movieId: `other-${i}`, status: 'seen', rating: 5 });
  }
  for (const id of ['anchor-a', 'anchor-b']) {
    catalogue.push(film(id, ['运动', '赛车', '竞技'], { genres: ['剧情', '运动'] }));
    feedback.push({ movieId: id, status: 'seen', rating: 5 });
  }
  const result = rankMovies(catalogue, { feedback }, {});
  assert.equal(result[0].movie.id, 'specific');
  assert.ok(result[0].score > result.find(row => row.movie.id === 'generic')!.score);
  assert.ok(result[0].reasons.some(reason => reason.includes('anchor-a') && reason.includes('5 星') && reason.includes('赛车')));
  assert.ok(!result.find(row => row.movie.id === 'generic')!.reasons.some(reason => reason.includes('共享「剧情」')));
});

test('English and Chinese aliases collapse to one feature with no duplicate signal', () => {
  const catalogue = [
    film('anchor', ['科幻', '运动', '传记', '赛车', '博弈']),
    film('candidate', ['科幻', '运动', '传记', '赛车', '博弈']),
    film('other', ['历史']),
  ];
  const aliases = catalogue.map(movie => movie.id === 'other' ? movie : ({
    ...movie, tags: [...movie.tags, 'scifi', 'sci-fi', 'sport', 'sports', 'biography', 'motorsport', 'mindgames'],
  }));
  const profile: Profile = { feedback: [{ movieId: 'anchor', status: 'seen', rating: 5 }] };
  const original = rankMovies(catalogue, profile, {});
  const duplicate = rankMovies(aliases, profile, {});
  assert.deepEqual(original.map(row => ({ ...row, movie: row.movie.id })), duplicate.map(row => ({ ...row, movie: row.movie.id })));
  assert.deepEqual(explainProfile(catalogue, profile), explainProfile(aliases, profile));
});

test('a low-rated close neighbour lowers rank and is honestly identified in its explanation', () => {
  const catalogue = [film('anchor-low', ['法庭', '证词']), film('close', ['法庭', '证词']), film('different', ['冒险'])];
  const rated = rankMovies(catalogue, { feedback: [{ movieId: 'anchor-low', status: 'seen', rating: 1 }] }, {});
  const neutral = rankMovies(catalogue, { feedback: [{ movieId: 'anchor-low', status: 'seen', rating: 3 }] }, {});
  const close = rated.find(row => row.movie.id === 'close')!;
  assert.ok(close.score < neutral.find(row => row.movie.id === 'close')!.score);
  assert.equal(rated[0].movie.id, 'different');
  assert.ok(close.reasons.some(reason => reason.includes('anchor-low') && reason.includes('1 星') && reason.includes('法庭')));
});

test('missing, invalid and neutral ratings never generate nearest-neighbour liking evidence', () => {
  const catalogue = [film('anchor', ['法庭', '证词']), film('close', ['法庭', '证词'])];
  const neutral = rankMovies(catalogue, { feedback: [{ movieId: 'anchor', status: 'seen', rating: 3 }] }, {});
  for (const rating of [undefined, null, 0, 6, Number.NaN]) {
    const result = rankMovies(catalogue, { feedback: [{ movieId: 'anchor', status: 'seen', rating }] }, {});
    assert.deepEqual(result, neutral);
    assert.ok(!result[0].reasons.some(reason => reason.includes('anchor')));
  }
});

test('a shared viewing mood is not presented as specific nearest-neighbour story evidence', () => {
  const catalogue = [
    film('historical-anchor', ['历史'], { mood: ['思考', '沉浸'] }),
    film('space-candidate', ['科幻'], { mood: ['思考', '沉浸'] }),
  ];
  const result = rankMovies(catalogue, { feedback: [{ movieId: 'historical-anchor', status: 'seen', rating: 5 }] }, {});
  assert.ok(!result[0].reasons.some(reason => reason.includes('historical-anchor')));
});
