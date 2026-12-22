import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../../config/environment';
import {
  analyzeMessageScamRisk,
  type ScamCategory,
  type ScamSeverity,
} from './scam-shield';
import { predictChatSpam, selectedModel } from './spam-classifier';

export interface SpamPrediction {
  label: boolean;
  score: number;
  model: string;
  severity: ScamSeverity;
  category: ScamCategory;
  categoryLabel: string;
  reasons: string[];
  safetyTip: string;
}

@Injectable()
export class SpamDetectionService {
  private readonly logger = new Logger(SpamDetectionService.name);

  constructor(
    @Inject(ConfigService)
    private readonly config: ConfigService<Environment, true>,
  ) {}

  private async fetchExternalMl(message: string): Promise<number | undefined> {
    const origin = this.config.get('SPAM_DETECTION_URL', { infer: true });
    if (!origin) return;
    try {
      const response = await fetch(`${origin}/api/predict`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message }),
        signal: AbortSignal.timeout(1200),
      });
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      const value: unknown = await response.json();
      if (!value || typeof value !== 'object') throw new Error('INVALID_BODY');
      const result = value as Record<string, unknown>;
      if (
        ![0, 1].includes(result.label as number) ||
        typeof result.risk_score !== 'number' ||
        !Number.isFinite(result.risk_score) ||
        result.risk_score < 0 ||
        result.risk_score > 1 ||
        result.model !== selectedModel.name ||
        result.weights_sha256 !== selectedModel.sha256
      ) {
        throw new Error('INVALID_RESULT');
      }
      return result.risk_score;
    } catch (error) {
      this.logger.warn(
        `Spam detection ML fallback active: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return;
    }
  }

  async predict(
    message: string,
    options?: { isStrangerRequest?: boolean },
  ): Promise<SpamPrediction | null> {
    if (!message.trim()) return null;
    const remoteMl = await this.fetchExternalMl(message);
    const mlPrediction = predictChatSpam(message, remoteMl);
    const assessment = analyzeMessageScamRisk(message, mlPrediction, options);
    return {
      label: assessment.suspicious,
      score: assessment.score,
      model: assessment.model.slice(0, 100),
      severity: assessment.severity,
      category: assessment.category,
      categoryLabel: assessment.categoryLabel,
      reasons: assessment.reasons,
      safetyTip: assessment.safetyTip,
    };
  }
}
