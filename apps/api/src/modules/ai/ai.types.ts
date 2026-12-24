export type AiProviderName = 'gemini' | 'disabled';

export interface StructuredGenerationRequest {
  readonly model: string;
  readonly systemInstruction: string;
  readonly userText: string;
  readonly responseJsonSchema: Record<string, unknown>;
  readonly timeoutMs: number;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
}

export type StructuredGenerationResult =
  | {
      readonly ok: true;
      readonly rawJsonText: string;
      readonly durationMs: number;
      readonly finishReason?: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'missing_api_key'
        | 'invalid_model'
        | 'timeout'
        | 'network_error'
        | 'rate_limited'
        | 'auth_error'
        | 'bad_request'
        | 'provider_error'
        | 'empty_response'
        | 'safety_blocked'
        | 'unsupported_finish_reason';
      readonly statusCode?: number;
      readonly retryAfterMs?: number;
      readonly durationMs: number;
      readonly finishReason?: string;
    };

export interface AiTextProvider {
  readonly name: 'gemini';
  generateStructuredJson(request: StructuredGenerationRequest): Promise<StructuredGenerationResult>;
}
