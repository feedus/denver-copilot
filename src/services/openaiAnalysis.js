import OpenAI from 'openai';
import { z } from 'zod';
import logger from '../utils/logger.js';

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// Schema for what we expect from the LLM (more forgiving)
const LlmResponseSchema = z.object({
  summary: z.string().max(1000),
  most_likely_high_f: z.number().int(),
  probability_of_most_likely: z.number().min(0).max(1).optional(),
  p_ge_strike: z.union([
    z.array(
      z.object({
        strike_f: z.number().int(),
        prob: z.number().min(0).max(1),
      })
    ),
    z.record(z.number()), // Handle object format like { "55": 0.95, "60": 0.80 }
  ]).optional().default([]),
  risk_factors: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      what_to_watch: z.string(),
    })
  ).max(5).optional().default([]),
  triggers: z.array(
    z.object({
      if_condition: z.string(),
      then_outcome: z.string(),
    })
  ).max(5).optional().default([]),
  confidence: z.number().min(0).max(1),
  confidence_rationale: z.string().max(500).optional().default(''),
});

// Full output schema (includes pre-filled fields)
const AnalysisSchema = z.object({
  station: z.string(),
  date_local: z.string(),
  as_of_local: z.string(),
  summary: z.string().max(1000),
  most_likely_high_f: z.number().int(),
  probability_of_most_likely: z.number().min(0).max(1),
  p_ge_strike: z.array(
    z.object({
      strike_f: z.number().int(),
      prob: z.number().min(0).max(1),
    })
  ),
  risk_factors: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      what_to_watch: z.string(),
    })
  ).max(5),
  triggers: z.array(
    z.object({
      if_condition: z.string(),
      then_outcome: z.string(),
    })
  ).max(5),
  confidence: z.number().min(0).max(1),
  confidence_rationale: z.string().max(500),
});

const SYSTEM_PROMPT = `You are a weather market analyst specializing in daily temperature settlement markets.

STRICT RULES:
1. You must NOT invent temperatures or probabilities. Use ONLY the provided deterministic data.
2. "most_likely_high_f" MUST be the mode of the provided distribution (most frequent value).
3. All "prob" values in p_ge_strike MUST come directly from the provided cumulative_ge data.
4. Confidence is your subjective assessment (0-1) of how reliable today's distribution is.
5. Focus on actionable insight: what has happened, what is most likely, and what could change it.

DENVER-SPECIFIC KNOWLEDGE:
- Settlement is based on Denver International Airport (KDEN) official obs
- Denver can have "midnight highs" where the warmest temp occurs just after midnight from a departing warm air mass
- Chinook winds (downsloping from the west) can cause rapid warming even late in the day
- Fronts arriving from the north/northeast can drop temps rapidly
- Calm, sunny days often plateau by 1-2 PM and drift sideways
- Upslope (east/northeast wind) generally suppresses temperatures
- Wind shifts from south/southwest to north/northwest signal frontal passage

Respond with ONLY a valid JSON object. No markdown, no explanation outside the JSON.

REQUIRED JSON STRUCTURE (follow this exactly):
{
  "summary": "Brief analysis of current conditions and outlook (max 1000 chars)",
  "most_likely_high_f": 58,
  "probability_of_most_likely": 0.15,
  "p_ge_strike": [
    {"strike_f": 55, "prob": 0.92},
    {"strike_f": 60, "prob": 0.45}
  ],
  "risk_factors": [
    {
      "name": "Chinook potential",
      "description": "West winds could bring late warming",
      "what_to_watch": "Wind direction shift to westerly"
    }
  ],
  "triggers": [
    {
      "if_condition": "Wind shifts to west >15kt",
      "then_outcome": "Could add 3-5°F to high"
    }
  ],
  "confidence": 0.75,
  "confidence_rationale": "Stable pattern with good sample size"
}`;

/**
 * Format features for prompt
 */
function formatFeatures(features) {
  const lines = [
    `Local Hour: ${features.local_hour ?? features.localHour ?? 'N/A'}`,
    `Current Temp: ${features.current_temp_f ?? features.currentTempF ?? 'N/A'}°F`,
    `Max So Far: ${features.max_so_far_f ?? features.maxSoFarF ?? 'N/A'}°F`,
    `Hours Since Max: ${features.hours_since_max ?? features.hoursSinceMax ?? 'N/A'}`,
    `Min So Far: ${features.min_so_far_f ?? features.minSoFarF ?? 'N/A'}°F`,
    `Temp Trend (60m): ${features.temp_trend_60m_f ?? features.tempTrend60mF ?? 'N/A'}°F`,
    `Temp Trend (3h): ${features.temp_trend_3h_f ?? features.tempTrend3hF ?? 'N/A'}°F`,
    `Pressure Trend (3h): ${features.pressure_trend_3h_inhg ?? features.pressureTrend3hInhg ?? 'N/A'} inHg`,
    `Wind: ${features.wind_dir_latest_deg ?? features.windDirLatestDeg ?? 'VRB'}° at ${features.wind_speed_latest_kt ?? features.windSpeedLatestKt ?? 0} kt`,
    `Wind Max (3h): ${features.wind_max_3h_kt ?? features.windMax3hKt ?? 'N/A'} kt`,
    `Dewpoint: ${features.dewpoint_latest_f ?? features.dewpointLatestF ?? 'N/A'}°F`,
    `METAR Count Today: ${features.metar_count_today ?? features.metarCountToday ?? 0}`,
  ];
  return lines.join('\n');
}

/**
 * Format recent observations for prompt
 */
function formatRecentObs(observations) {
  return observations
    .slice(0, 10)
    .map((obs) => {
      const time = new Date(obs.observed_at_utc).toISOString();
      const wind = obs.wind_variable
        ? `VRB${obs.wind_speed_kt}`
        : `${obs.wind_dir_deg ?? '---'}/${obs.wind_speed_kt}`;
      const gust = obs.wind_gust_kt ? `G${obs.wind_gust_kt}` : '';
      return `${time}: ${obs.temp_f}°F, Wind ${wind}${gust}kt, Alt ${obs.altimeter_inhg}`;
    })
    .join('\n');
}

/**
 * Format probabilities for prompt
 */
function formatProbabilities(probabilities) {
  const lines = [
    `Total Days in Sample: ${probabilities.total_days}`,
    '',
    'Statistics:',
    `  Mean: ${probabilities.stats.mean}°F`,
    `  Median: ${probabilities.stats.median}°F`,
    `  Mode: ${probabilities.stats.mode}°F`,
    `  Range: ${probabilities.stats.min}°F to ${probabilities.stats.max}°F`,
    `  P10/P90: ${probabilities.stats.p10}°F / ${probabilities.stats.p90}°F`,
    '',
    'Probability Distribution (P(tmax = X)):',
    ...Object.entries(probabilities.probabilities)
      .sort((a, b) => parseInt(a[0]) - parseInt(b[0]))
      .map(([temp, prob]) => `  ${temp}°F: ${(prob * 100).toFixed(1)}%`),
    '',
    'Cumulative Probabilities (P(tmax >= X)):',
    ...Object.entries(probabilities.cumulative_ge)
      .sort((a, b) => parseInt(a[0]) - parseInt(b[0]))
      .map(([temp, prob]) => `  >=${temp}°F: ${(prob * 100).toFixed(1)}%`),
  ];
  return lines.join('\n');
}

/**
 * Generate OpenAI analysis
 * @param {Object} params
 * @returns {Promise<Object>} Analysis result with usage stats
 */
export async function generateAnalysis({
  station,
  dateLocal,
  asOfLocal,
  features,
  observations,
  probabilities,
  filtersApplied,
}) {
  logger.info('Generating OpenAI analysis', { station, dateLocal });

  const latestRaw = observations[0]?.raw_metar || 'N/A';

  const userPrompt = `## Current Conditions (as of ${asOfLocal})
${formatFeatures(features)}

## Recent METAR Observations (last 6 hours)
${formatRecentObs(observations)}

## Latest Raw METAR
${latestRaw}

## Deterministic Probability Distribution (TMAX)
${formatProbabilities(probabilities)}

## Filters Applied
Seasonal Window: ${filtersApplied.seasonal_window}
Temperature Range Filter: ${filtersApplied.temp_range}
Time Regime: ${filtersApplied.time_regime}
Sample Size: ${filtersApplied.sample_size}
Filter Widened: ${filtersApplied.widened}

Produce your analysis as JSON.`;

  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';

  /**
   * Transform and validate LLM response, merging with known values
   */
  function processLlmResponse(content, usage) {
    // Log raw response for debugging
    logger.debug('Raw LLM response', { content });

    const parsed = JSON.parse(content);

    // Validate with forgiving schema
    const llmData = LlmResponseSchema.parse(parsed);

    // Transform p_ge_strike if it's an object instead of array
    let pGeStrike = llmData.p_ge_strike || [];
    if (!Array.isArray(pGeStrike)) {
      // Convert object like { "55": 0.95 } to array format
      pGeStrike = Object.entries(pGeStrike).map(([temp, prob]) => ({
        strike_f: parseInt(temp, 10),
        prob: typeof prob === 'number' ? prob : parseFloat(prob),
      }));
    }

    // Calculate probability_of_most_likely from probabilities if not provided
    let probabilityOfMostLikely = llmData.probability_of_most_likely;
    if (probabilityOfMostLikely === undefined && probabilities?.probabilities) {
      const modeTemp = llmData.most_likely_high_f;
      probabilityOfMostLikely = probabilities.probabilities[modeTemp] || 0;
    }

    // Build final validated object with pre-filled fields
    const validated = {
      station,
      date_local: dateLocal,
      as_of_local: asOfLocal,
      summary: llmData.summary,
      most_likely_high_f: llmData.most_likely_high_f,
      probability_of_most_likely: probabilityOfMostLikely || 0,
      p_ge_strike: pGeStrike,
      risk_factors: llmData.risk_factors || [],
      triggers: llmData.triggers || [],
      confidence: llmData.confidence,
      confidence_rationale: llmData.confidence_rationale || '',
    };

    logger.info('OpenAI analysis complete', {
      model,
      promptTokens: usage?.prompt_tokens,
      completionTokens: usage?.completion_tokens,
    });

    return {
      analysis: validated,
      model,
      promptTokens: usage?.prompt_tokens || 0,
      completionTokens: usage?.completion_tokens || 0,
    };
  }

  try {
    const response = await openai.chat.completions.create({
      model,
      response_format: { type: 'json_object' },
      temperature: 0.3,
      max_tokens: 1500,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
    });

    const content = response.choices[0]?.message?.content;
    if (!content) {
      throw new Error('Empty response from OpenAI');
    }

    return processLlmResponse(content, response.usage);
  } catch (error) {
    // Retry once on failure
    logger.warn('OpenAI analysis failed, retrying', { error: error.message });

    try {
      const response = await openai.chat.completions.create({
        model,
        response_format: { type: 'json_object' },
        temperature: 0.3,
        max_tokens: 1500,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      });

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('Empty response from OpenAI on retry');
      }

      return processLlmResponse(content, response.usage);
    } catch (retryError) {
      logger.error('OpenAI analysis failed after retry', { error: retryError.message });
      return {
        analysis: null,
        model,
        promptTokens: 0,
        completionTokens: 0,
        error: retryError.message,
      };
    }
  }
}

export { AnalysisSchema };
export default generateAnalysis;
