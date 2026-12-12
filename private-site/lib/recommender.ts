/**
 * Private-hosting adaptation of getnewmovie's hard-filter / current-context /
 * seen-exclusion / diversity semantics. This does not host its FastAPI service.
 * Scores are transparent ranking heuristics, never probabilities or calibrated
 * predictions. Only supplied catalogue metadata and explicit feedback are used.
 */
export type Movie = {
  id: string;
  title: string;
  originalTitle?: string;
  year: number;
  director?: string;
  runtime: number | null;
  runtimeStatus?: 'verified' | 'reference';
  genres: string[];
  tags: string[];
  mood: string[];
  hook: string;
  tradeoff: string;
  sourceUrl: string;
  sourceStatus?: string;
  posterUrl?: string | null;
  doubanId?: string | null;
};

export type Feedback = {
  movieId: string;
  status: 'seen' | 'wish' | 'nope';
  rating?: number | null;
  updatedAt?: string;
};

export type Context = {
  mood?: string;
  maxMinutes?: number | null;
  excludeTags?: string[];
  query?: string;
};

export type Profile = {
  feedback: Feedback[];
  seedTags?: string[];
  sessionSkipped?: string[];
};

export type RankedMovie = {
  movie: Movie;
  /** Base contextual ranking score; diversity and exploration may reorder it. */
  score: number;
  reasons: string[];
  exploration: boolean;
};

export type ProfileSummary = {
  ratedCount: number;
  wishCount: number;
  seenCount: number;
  /** Positive learned feature weights plus any small, decaying supplied seed. */
  topTags: Array<{ name: string; weight: number }>;
};

const ALIASES: Record<string, string> = {
  'sci-fi': '科幻', scifi: '科幻', 'science fiction': '科幻', 'science-fiction': '科幻',
  sciencefiction: '科幻',
  comedy: '喜剧', drama: '剧情', action: '动作', thriller: '惊悚', mystery: '悬疑',
  romance: '爱情', animation: '动画', family: '家庭', documentary: '纪录片',
  crime: '犯罪', war: '战争', history: '历史', historical: '历史', horror: '恐怖',
  fantasy: '奇幻', adventure: '冒险', music: '音乐', poker: '扑克',
  sport: '运动', sports: '运动', biography: '传记', biopic: '传记',
  motorsport: '赛车', 'motor sport': '赛车', 'motor racing': '赛车', racing: '赛车',
  '赛车运动': '赛车', competition: '竞技', '竞赛': '竞技',
  mindgames: '博弈', 'mind games': '博弈', '心理博弈': '博弈', '斗智': '博弈',
  politics: '政治', costume: '古装', disaster: '灾难', nature: '自然',
  heist: '劫案', courtroom: '法庭', roadtrip: '公路', 'road trip': '公路',
  '德州扑克': '扑克', '德州扑克牌': '扑克', '温暖治愈': '治愈',
  '轻松解压': '轻松', '烧脑过瘾': '烧脑', '快节奏': '快节奏',
};

// Genre names are useful context, but a generic genre alone is weak evidence of
// individual taste. These are feature classes, never movie-specific overrides.
const BROAD_FEATURES = new Set([
  '剧情', '喜剧', '动作', '惊悚', '悬疑', '爱情', '动画', '家庭', '纪录片',
  '犯罪', '战争', '历史', '恐怖', '奇幻', '冒险', '音乐', '科幻', '传记',
  '运动', '古装', '灾难',
]);
const ATMOSPHERE = new Set(['轻松', '温暖', '治愈', '暖心', '专注', '紧张', '刺激', '振奋', '沉重', '压抑', '感动', '烧脑']);

function featureScale(tag: string): number {
  if (tag === '剧情') return 0.12;
  if (ATMOSPHERE.has(tag)) return 0.25;
  return BROAD_FEATURES.has(tag) ? 0.55 : 1;
}

function normal(value: string): string {
  const text = String(value ?? '').normalize('NFKC').trim().toLowerCase();
  return ALIASES[text] ?? text;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.map(normal).filter(Boolean))];
}

function features(movie: Movie): string[] {
  // Duplicated fields and repeated tags cannot increase a movie's influence.
  return unique([...movie.genres, ...movie.tags, ...movie.mood]);
}

function contentFeatures(movie: Movie): string[] {
  // A viewing mood is not a story topic. In particular, two films both labelled
  // "thoughtful" do not thereby become close content neighbours.
  return unique([...movie.genres, ...movie.tags]);
}

type KeywordRule = {
  label: string;
  kind: 'mood' | 'topic';
  terms: string[];
  features: string[];
  exclude?: string[];
};

/** A bounded dictionary, not unrestricted natural-language understanding. */
const KEYWORDS: KeywordRule[] = [
  { label: '轻松', kind: 'mood', terms: ['轻松', '解压', '不费脑', '搞笑', '好笑'], features: ['轻松', '喜剧', '幽默', '搞笑'], exclude: ['轻松', '喜剧', '幽默'] },
  { label: '烧脑', kind: 'mood', terms: ['烧脑', '动脑'], features: ['烧脑', '悬疑', '推理', '反转', '谜团'], exclude: ['烧脑'] },
  { label: '紧张', kind: 'mood', terms: ['紧张', '刺激'], features: ['紧张', '刺激', '惊悚', '动作'], exclude: ['紧张', '惊悚'] },
  { label: '治愈', kind: 'mood', terms: ['治愈', '温暖', '暖心'], features: ['治愈', '温暖', '暖心'], exclude: ['治愈', '温暖'] },
  { label: '扑克', kind: 'topic', terms: ['扑克', '德州扑克', 'poker'], features: ['扑克'] },
  { label: '博弈', kind: 'topic', terms: ['博弈', '策略'], features: ['博弈', '策略'] },
  { label: '历史', kind: 'topic', terms: ['历史', '史诗'], features: ['历史', '史诗'] },
  { label: '科幻', kind: 'topic', terms: ['科幻', '太空', 'science fiction', 'sci-fi'], features: ['科幻', '太空'] },
  { label: '爱情', kind: 'topic', terms: ['爱情', '恋爱', '浪漫'], features: ['爱情', '浪漫'] },
  { label: '悬疑', kind: 'topic', terms: ['悬疑', '推理', '反转', '侦探'], features: ['悬疑', '推理', '反转', '谜团', '侦探'] },
  { label: '犯罪', kind: 'topic', terms: ['犯罪', '警匪', '黑帮'], features: ['犯罪', '警匪', '黑帮'] },
  { label: '喜剧', kind: 'topic', terms: ['喜剧'], features: ['喜剧', '幽默'] },
  { label: '动作', kind: 'topic', terms: ['动作', '打斗'], features: ['动作', '打斗'] },
  { label: '冒险', kind: 'topic', terms: ['冒险', '探险'], features: ['冒险', '探险'] },
  { label: '恐怖', kind: 'topic', terms: ['恐怖', '鬼片'], features: ['恐怖'], exclude: ['恐怖'] },
  { label: '战争', kind: 'topic', terms: ['战争', '战场'], features: ['战争'] },
  { label: '动画', kind: 'topic', terms: ['动画', '动漫'], features: ['动画'] },
  { label: '家庭', kind: 'topic', terms: ['家庭', '亲情'], features: ['家庭', '亲情'] },
  { label: '纪录片', kind: 'topic', terms: ['纪录片', '纪实'], features: ['纪录片', '纪实'] },
  { label: '奇幻', kind: 'topic', terms: ['奇幻', '魔法'], features: ['奇幻', '魔法'] },
];

function latestFeedback(profile: Profile): Map<string, Feedback> {
  const result = new Map<string, Feedback>();
  for (const item of profile.feedback) {
    if (!item.movieId || !['seen', 'wish', 'nope'].includes(item.status)) continue;
    const previous = result.get(item.movieId);
    const oldTime = Date.parse(previous?.updatedAt ?? '');
    const newTime = Date.parse(item.updatedAt ?? '');
    if (previous && Number.isFinite(oldTime) && Number.isFinite(newTime) && newTime < oldTime) continue;
    result.set(item.movieId, item);
  }
  return result;
}

function validRating(item: Feedback): number | null {
  // A stale rating field on a changed status must not silently remain active.
  return item.status === 'seen' && Number.isInteger(item.rating) &&
    Number(item.rating) >= 1 && Number(item.rating) <= 5 ? Number(item.rating) : null;
}

function signal(item: Feedback): number {
  const rating = validRating(item);
  if (rating !== null) return [-3, -1.65, 0, 1.65, 3][rating - 1];
  if (item.status === 'wish') return 0.32;
  if (item.status === 'nope') return -0.38;
  return 0; // Merely watching a film is not evidence of liking it.
}

function rounded(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function prepare(catalogue: Movie[], profile: Profile) {
  const movies = [...new Map(catalogue.map(movie => [movie.id, movie])).values()];
  const byId = new Map(movies.map(movie => [movie.id, movie]));
  const feedback = latestFeedback(profile);
  const df = new Map<string, number>();
  const vectors = new Map<string, Map<string, number>>();
  const movieFeatures = new Map<string, string[]>();
  for (const movie of movies) {
    const values = features(movie);
    movieFeatures.set(movie.id, values);
    for (const tag of values) df.set(tag, (df.get(tag) ?? 0) + 1);
  }
  const idf = new Map([...df].map(([tag, frequency]) => [
    tag, (0.25 + Math.log((movies.length + 1) / (frequency + 1))) * featureScale(tag),
  ]));
  for (const movie of movies) {
    const entries = movieFeatures.get(movie.id)!.map(tag => [
      tag, idf.get(tag) ?? 0,
    ] as const);
    const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
    // Each film contributes a fixed total mass; long metadata cannot dominate.
    vectors.set(movie.id, new Map(entries.map(([tag, weight]) => [tag, total ? weight / total : 0])));
  }

  const weights = new Map<string, number>();
  const liked = new Set<string>();
  const wished = new Set<string>();
  const interests = new Set<string>();
  const ratedNeighbours: Array<{ movie: Movie; rating: number; values: string[] }> = [];
  let ratedCount = 0;
  let wishCount = 0;
  let seenCount = 0;
  for (const item of feedback.values()) {
    const rating = validRating(item);
    if (rating !== null) ratedCount++;
    if (item.status === 'seen') seenCount++;
    if (item.status === 'wish') wishCount++;
    const movie = byId.get(item.movieId);
    if (!movie) continue; // Unknown identity: count it, invent no content labels.
    if (rating !== null && rating !== 3) ratedNeighbours.push({ movie, rating, values: contentFeatures(movie) });
    const strength = signal(item);
    if (!strength) continue;
    for (const [tag, weight] of vectors.get(movie.id)!) {
      weights.set(tag, (weights.get(tag) ?? 0) + strength * weight);
      if (rating !== null && rating >= 4) liked.add(tag);
      if (item.status === 'wish') wished.add(tag);
    }
    if (strength > 0) {
      const specific = unique(movie.tags).filter(tag => tag !== '剧情');
      for (const tag of specific.length ? specific : unique(movie.genres)) interests.add(tag);
    }
  }
  // Saturation prevents numerous repetitions from overwhelming current intent.
  for (const [tag, weight] of weights) weights.set(tag, 3 * Math.tanh(weight / 3));
  const seed = unique(profile.seedTags ?? []);
  const seedMass = 0.15 / (1 + ratedCount * 0.75);
  for (const tag of seed) {
    weights.set(tag, Math.min(3, (weights.get(tag) ?? 0) + seedMass / seed.length));
    interests.add(tag);
  }
  return { movies, feedback, vectors, movieFeatures, weights, liked, wished, interests, idf, ratedNeighbours,
    seed: new Set(seed), ratedCount, wishCount, seenCount };
}

type NeighbourEvidence = {
  movie: Movie;
  rating: number;
  shared: string[];
  similarity: number;
  contribution: number;
};

function nearestEvidence(movie: Movie, data: ReturnType<typeof prepare>) {
  const values = contentFeatures(movie);
  const positive: NeighbourEvidence[] = [];
  const negative: NeighbourEvidence[] = [];
  for (const neighbour of data.ratedNeighbours) {
    if (neighbour.movie.id === movie.id) continue;
    const shared = values.filter(tag => neighbour.values.includes(tag));
    if (!shared.length) continue;
    const union = new Set([...values, ...neighbour.values]);
    const sharedMass = shared.reduce((sum, tag) => sum + (data.idf.get(tag) ?? 0), 0);
    const unionMass = [...union].reduce((sum, tag) => sum + (data.idf.get(tag) ?? 0), 0);
    const informative = shared.filter(tag => tag !== '剧情' && !ATMOSPHERE.has(tag));
    const specific = informative.filter(tag => !BROAD_FEATURES.has(tag));
    // Weighted Jaccard penalizes missing metadata through the union. Reliability
    // prevents an exact match on a lone generic genre from becoming strong proof.
    const reliability = specific.length >= 2 ? 1 : specific.length === 1 ? 0.9
      : informative.length >= 2 ? 0.65 : informative.length === 1 ? 0.35 : 0.025;
    const similarity = unionMass > 0 ? (sharedMass / unionMass) * reliability : 0;
    const strength = neighbour.rating === 1 || neighbour.rating === 5 ? 1 : 0.55;
    const evidence = { movie: neighbour.movie, rating: neighbour.rating, shared,
      similarity, contribution: similarity * strength };
    (neighbour.rating >= 4 ? positive : negative).push(evidence);
  }
  const compare = (a: NeighbourEvidence, b: NeighbourEvidence) => b.contribution - a.contribution || a.movie.id.localeCompare(b.movie.id);
  positive.sort(compare);
  negative.sort(compare);
  // Fixed denominator: one neighbour is weaker evidence than several, and an
  // abundance of vaguely related rated titles cannot accumulate without bound.
  const aggregate = (items: NeighbourEvidence[]) => items.slice(0, 3)
    .reduce((sum, item, index) => sum + item.contribution * [1, 0.55, 0.25][index], 0) / 1.8;
  return {
    score: 2.5 * (aggregate(positive) - aggregate(negative)),
    positive: positive.slice(0, 3), negative: negative.slice(0, 3),
    bestPositive: positive.reduce((best, item) => Math.max(best, item.similarity), 0),
  };
}

function neighbourLabels(evidence: NeighbourEvidence, data: ReturnType<typeof prepare>): string[] {
  return evidence.shared.filter(tag => tag !== '剧情' && !ATMOSPHERE.has(tag))
    .sort((a, b) => Number(BROAD_FEATURES.has(a)) - Number(BROAD_FEATURES.has(b)) ||
      (data.idf.get(b) ?? 0) - (data.idf.get(a) ?? 0) || a.localeCompare(b, 'zh-CN'))
    .slice(0, 3);
}

function queryRules(query: string): { positive: KeywordRule[]; exclusions: string[] } {
  const positive = new Set<KeywordRule>();
  const exclusions = new Set<string>();
  const clauses = query.normalize('NFKC').toLowerCase().split(/[，,。；;!！?？\n]|但是|不过|而是|但/);
  for (const clause of clauses) {
    for (const rule of KEYWORDS) {
      for (const term of rule.terms) {
        const index = clause.indexOf(term);
        if (index < 0) continue;
        const before = clause.slice(0, index);
        const negative = [...before.matchAll(/不要|不想看|不看|排除|避免|拒绝|不喜欢|别推荐/g)].at(-1)?.index ?? -1;
        const affirmative = [...before.matchAll(/(?<!不)想看|(?<!不)想要|来点|换成|改成/g)].at(-1)?.index ?? -1;
        if (negative >= 0 && negative > affirmative) {
          for (const feature of rule.exclude ?? rule.features) exclusions.add(normal(feature));
        } else {
          positive.add(rule);
        }
      }
    }
  }
  return { positive: [...positive], exclusions: [...exclusions] };
}

function matches(values: string[], target: string[]): boolean {
  return target.some(tag => values.includes(normal(tag)));
}

function currentMood(value: string | undefined): { explicit: boolean; label: string; target: string[] } {
  const label = (value ?? '').trim().slice(0, 80);
  if (!label) return { explicit: false, label: '', target: [] };
  if (['不限', '随便', '都行', 'any'].includes(normal(label))) return { explicit: true, label, target: [] };
  const rules = KEYWORDS.filter(rule => rule.kind === 'mood' && rule.terms.some(term => label.includes(term)));
  return { explicit: true, label, target: rules.length ? unique(rules.flatMap(rule => rule.features)) : [normal(label)] };
}

type Candidate = RankedMovie & {
  order: number;
  values: string[];
  learningScore: number;
  unfamiliar: boolean;
  moodMatch: boolean;
  queryMatch: boolean;
};

function diversityPenalty(candidate: Candidate, selected: Candidate[]): number {
  const genres = unique(candidate.movie.genres);
  let overlap = 0;
  let sameDirector = false;
  for (const previous of selected.slice(-3)) {
    const other = unique(previous.movie.genres);
    const union = new Set([...genres, ...other]).size;
    overlap = Math.max(overlap, union ? genres.filter(genre => other.includes(genre)).length / union : 0);
    sameDirector ||= Boolean(candidate.movie.director && previous.movie.director && normal(candidate.movie.director) === normal(previous.movie.director));
  }
  return 0.35 * overlap + (sameDirector ? 0.4 : 0);
}

export function rankMovies(catalogue: Movie[], profile: Profile, context: Context, limit = 20): RankedMovie[] {
  const amount = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : 20;
  if (!amount) return [];
  const data = prepare(catalogue, profile);
  const parsed = queryRules(context.query ?? '');
  const mood = currentMood(context.mood);
  const rules = parsed.positive.filter(rule => !mood.explicit || rule.kind !== 'mood');
  const excludedTags = unique([...(context.excludeTags ?? []), ...parsed.exclusions]);
  const skipped = new Set(profile.sessionSkipped ?? []);
  const hasLimit = context.maxMinutes !== undefined && context.maxMinutes !== null;
  if (hasLimit && (!Number.isFinite(context.maxMinutes) || Number(context.maxMinutes) <= 0)) return [];
  const candidates: Candidate[] = [];
  for (const [order, movie] of data.movies.entries()) {
    const feedback = data.feedback.get(movie.id);
    if (feedback?.status === 'seen' || feedback?.status === 'nope' || skipped.has(movie.id)) continue;
    if (hasLimit && (movie.runtime === null || !Number.isFinite(movie.runtime) || movie.runtime <= 0 || movie.runtime > Number(context.maxMinutes))) continue;
    const values = data.movieFeatures.get(movie.id)!;
    if (excludedTags.some(tag => values.includes(tag))) continue;
    const globalAffinity = [...data.vectors.get(movie.id)!].reduce((sum, [tag, weight]) => sum + weight * (data.weights.get(tag) ?? 0), 0);
    const neighbours = nearestEvidence(movie, data);
    // Explicit rated neighbours dominate; the global tag average is only a weak
    // background signal, so sparse generic metadata cannot exploit its mean.
    const learningScore = neighbours.score + 0.12 * globalAffinity;
    const matched = rules.filter(rule => matches(values, rule.features));
    const moodMatch = mood.target.length > 0 && matches(values, mood.target);
    const moodMatches = matched.filter(rule => rule.kind === 'mood');
    const topicMatches = matched.filter(rule => rule.kind === 'topic');
    let score = 1 + learningScore + (feedback?.status === 'wish' ? 0.2 : 0);
    if (moodMatch) score += 12; // Current explicit mood outranks historical signals.
    if (moodMatches.length) score += 8;
    if (topicMatches.length) score += 4 + Math.min(1, (topicMatches.length - 1) * 0.5);

    const reasons: string[] = [];
    if (moodMatch) reasons.push(`符合这次的「${mood.label}」偏好`);
    if (matched.length) reasons.push(`呼应你这次提到的「${matched.slice(0, 2).map(rule => rule.label).join('、')}」`);
    const positiveTags = values.filter(tag => tag !== '剧情' && (data.weights.get(tag) ?? 0) > 0.001)
      .sort((a, b) => (data.weights.get(b) ?? 0) - (data.weights.get(a) ?? 0));
    const wishedTags = positiveTags.filter(tag => data.wished.has(tag));
    const seedTags = positiveTags.filter(tag => data.seed.has(tag));
    const supporting = neighbours.positive.filter(item => item.contribution >= 0.015 && neighbourLabels(item, data).length).slice(0, 2);
    for (const neighbour of supporting) reasons.push(`参考你给《${neighbour.movie.title}》${neighbour.rating} 星：共有「${neighbourLabels(neighbour, data).join('、')}」`);
    const caution = neighbours.negative.find(item => item.contribution >= 0.025 && neighbourLabels(item, data).length);
    if (caution) reasons.push(`也接近你给《${caution.movie.title}》${caution.rating} 星的「${neighbourLabels(caution, data).join('、')}」线索，已降低排序`);
    if (!supporting.length && wishedTags.length) reasons.push(`与你想看片单中的「${wishedTags.slice(0, 2).join('、')}」线索相近`);
    else if (!supporting.length && seedTags.length) reasons.push(`参考初始兴趣「${seedTags.slice(0, 2).join('、')}」，权重较低`);
    if (feedback?.status === 'wish') reasons.push('你已经标记想看，可以从待看片单里选今晚这一部');
    if (!reasons.length) reasons.push('先给你一个可反馈的候选，评价后会重新排序');
    candidates.push({ movie, score: rounded(score), reasons: reasons.slice(0, 3), exploration: false,
      order, values, learningScore,
      unfamiliar: data.interests.size > 0 && neighbours.bestPositive < 0.22 &&
        !values.some(tag => data.seed.has(tag) || (data.interests.has(tag) && !BROAD_FEATURES.has(tag) && !ATMOSPHERE.has(tag))),
      moodMatch, queryMatch: matched.length > 0 });
  }

  const selected: Candidate[] = [];
  const remaining = [...candidates];
  const requireMood = candidates.some(candidate => candidate.moodMatch);
  const requireQuery = candidates.some(candidate => candidate.queryMatch);
  // The offset matters for a one-card UI: the fifth interaction can explore even
  // when the caller asks for limit=1 on every request. No invisible random state.
  const interactions = data.feedback.size + skipped.size;
  while (remaining.length && selected.length < amount) {
    const explorationSlot = (interactions + selected.length + 1) % 5 === 0;
    const exploratory = explorationSlot ? remaining.filter(candidate => candidate.unfamiliar &&
      candidate.values.some(tag => tag !== '剧情' && !ATMOSPHERE.has(tag)) &&
      candidate.learningScore >= -0.2 && (!requireMood || candidate.moodMatch) &&
      (!requireQuery || candidate.queryMatch)) : [];
    const pool = exploratory.length ? exploratory : remaining;
    let best = pool[0];
    for (const candidate of pool.slice(1)) {
      const current = candidate.score - diversityPenalty(candidate, selected);
      const prior = best.score - diversityPenalty(best, selected);
      if (current > prior || (current === prior && candidate.order < best.order)) best = candidate;
    }
    const exploration = exploratory.length > 0;
    selected.push({ ...best, exploration, reasons: exploration
      ? ['留一个探索位：试试已知偏好以外的题材', ...best.reasons].slice(0, 3)
      : best.reasons });
    remaining.splice(remaining.indexOf(best), 1);
  }
  return selected.map(({ movie, score, reasons, exploration }) => ({ movie, score, reasons, exploration }));
}

export function explainProfile(catalogue: Movie[], profile: Profile): ProfileSummary {
  const data = prepare(catalogue, profile);
  return {
    ratedCount: data.ratedCount, wishCount: data.wishCount, seenCount: data.seenCount,
    topTags: [...data.weights.entries()].filter(([, weight]) => weight > 0.001)
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'zh-CN'))
      .slice(0, 8).map(([name, weight]) => ({ name, weight: rounded(weight) })),
  };
}
