/** Internal credits, independent of provider currency charges. All amounts are integer units. */
export const creditUnits = 1000;
export const pilotAllowance = 1_000_000;
export const maximumUsageUnits = 1_000_000_000_000;
export const usageDefaults = {
  workspaceRpm: 120,
  botRpm: 60,
  visitorRpm: 10,
  workspaceConcurrency: 4,
  botConcurrency: 2,
  visitorConcurrency: 1,
};
export type UsageControls = typeof usageDefaults;
export type UsageKind =
  'knowledge_embedding' | 'search_embedding' | 'chat_generation' | 'website_crawl';
export interface CreditPrice {
  version: string;
  input: number;
  output: number;
}
export function creditCost(input: number, output: number, price: CreditPrice): number {
  for (const value of [input, output, price.input, price.output])
    if (!Number.isSafeInteger(value) || value < 0 || value > maximumUsageUnits)
      throw new Error('Invalid credit calculation');
  const cost =
    (BigInt(input) * BigInt(price.input) + BigInt(output) * BigInt(price.output) + 999n) / 1000n;
  if (cost > BigInt(maximumUsageUnits)) throw new Error('Credit calculation exceeds limit');
  return Number(cost);
}
export function formatCredits(units: number): string {
  return new Intl.NumberFormat('en', { maximumFractionDigits: 3 }).format(units / creditUnits);
}
export interface UsageSnapshot {
  period: string;
  resetsAt: string;
  policy: { allowance: number; cap: number | null; version: number; controls: UsageControls };
  totals: {
    spent: number;
    held: number;
    outstandingHeld: number;
    remaining: number;
    limit: number;
  };
  bots: Array<{
    id: string;
    name: string;
    spent: number;
    held: number;
    cap: number | null;
    version: number;
  }>;
  operations: Array<{
    id: string;
    chatbotId: string;
    kind: UsageKind;
    modelKey: string;
    state: string;
    reserved: number;
    charged: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    createdAt: string;
  }>;
}
