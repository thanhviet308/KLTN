import { Injectable } from '@nestjs/common';
import {
  PINGPONG_KNOWLEDGE_BASE,
  type KnowledgeChunk,
} from './pingpong-knowledge';

export interface RetrievedKnowledgeChunk {
  chunk: KnowledgeChunk;
  score: number;
}

const VIETNAMESE_STOPWORDS = new Set([
  'la',
  'gi',
  'co',
  'khong',
  'nhu',
  'the',
  'nao',
  'toi',
  'minh',
  'ban',
  'cho',
  'hoi',
  've',
  'cua',
  'trong',
  'va',
  'hay',
  'hoac',
  'duoc',
  'khong',
  'nay',
  'do',
  'khi',
  'thi',
  'de',
  'voi',
  'cac',
  'mot',
  'nhung',
  'bao',
  'nhieu',
  'sao',
  'lam',
  'cach',
  'giup',
  'em',
  'anh',
  'chi',
  'oi',
  'a',
  'nha',
  'nhe',
  'vay',
]);

export function normalizeVietnamese(input: string): string {
  return input
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeQuery(input: string): string[] {
  const norm = normalizeVietnamese(input);
  if (!norm) return [];
  const raw = norm.split(' ').filter((token) => token.length >= 2);
  const filtered = raw.filter((token) => !VIETNAMESE_STOPWORDS.has(token));
  return [...new Set(filtered.length ? filtered : raw)];
}

interface IndexedChunk {
  chunk: KnowledgeChunk;
  titleNorm: string;
  keywordsNorm: string[];
  contentNorm: string;
  tokenSet: Set<string>;
}

@Injectable()
export class PingPongRagService {
  private readonly indexed: IndexedChunk[];
  private readonly idf: Map<string, number>;

  constructor(chunks: readonly KnowledgeChunk[] = PINGPONG_KNOWLEDGE_BASE) {
    this.indexed = chunks.map((chunk) => {
      const titleNorm = normalizeVietnamese(chunk.title);
      const keywordsNorm = chunk.keywords.map((kw) => normalizeVietnamese(kw));
      const contentNorm = normalizeVietnamese(chunk.content);
      const allTokens = [
        ...tokenizeQuery(titleNorm),
        ...keywordsNorm.flatMap((kw) => tokenizeQuery(kw)),
        ...tokenizeQuery(contentNorm),
      ];
      return {
        chunk,
        titleNorm,
        keywordsNorm,
        contentNorm,
        tokenSet: new Set(allTokens),
      };
    });

    const docCount = Math.max(1, this.indexed.length);
    const df = new Map<string, number>();
    for (const item of this.indexed) {
      for (const token of item.tokenSet) {
        df.set(token, (df.get(token) ?? 0) + 1);
      }
    }
    this.idf = new Map<string, number>();
    for (const [token, count] of df) {
      this.idf.set(token, Math.log((docCount + 1) / (count + 0.5)) + 1);
    }
  }

  chunkCount(): number {
    return this.indexed.length;
  }

  retrieve(query: string, topK = 4, minScore = 1.2): RetrievedKnowledgeChunk[] {
    const queryNorm = normalizeVietnamese(query);
    if (!queryNorm) return [];
    const tokens = tokenizeQuery(queryNorm);
    if (!tokens.length) return [];

    const scored: RetrievedKnowledgeChunk[] = [];
    for (const item of this.indexed) {
      let score = 0;

      // Exact keyword phrase matches (strong signal)
      for (const kw of item.keywordsNorm) {
        if (kw.length >= 2 && queryNorm.includes(kw)) {
          score += kw.includes(' ') ? 5.0 : 2.8;
        }
      }

      // Weighted token matches with IDF
      for (const token of tokens) {
        const weight = this.idf.get(token) ?? 1.0;
        if (item.titleNorm.includes(token)) {
          score += 2.2 * weight;
        }
        if (
          item.keywordsNorm.some((kw) => kw === token || kw.includes(token))
        ) {
          score += 1.8 * weight;
        }
        if (item.contentNorm.includes(token)) {
          score += 0.9 * weight;
        }
      }

      if (score >= minScore) {
        scored.push({ chunk: item.chunk, score: Number(score.toFixed(3)) });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, Math.max(1, topK));
  }

  retrieveForConversation(
    messages: { role: 'user' | 'model'; text: string }[],
    topK = 4,
  ): RetrievedKnowledgeChunk[] {
    const recentUserTurns = messages
      .filter((m) => m.role === 'user')
      .slice(-2)
      .map((m) => m.text);
    const combinedQuery = recentUserTurns.join(' ');
    return this.retrieve(combinedQuery, topK);
  }

  formatContextBlock(hits: RetrievedKnowledgeChunk[]): string {
    if (!hits.length) return '';
    const sections = hits.map(
      (hit, index) =>
        `[${index + 1}] (${hit.chunk.id}) ${hit.chunk.title}: ${hit.chunk.content}`,
    );
    return [
      'PINGPONG_KNOWLEDGE_BASE_CONTEXT (authoritative facts from the PingPong system; use these exact numbers, prices, limits and feature names when answering questions about PingPong):',
      ...sections,
    ].join('\n');
  }
}
