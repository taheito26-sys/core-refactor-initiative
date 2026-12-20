import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { parseBankTable, parseCbeQatariRow, parseQiibEgp } from "../_shared/qar-egp-parse.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const BANKS_URL = "https://ta3weem.com/ar/currency-exchange-rates/QAR-EGP";
const CBE_URL = "https://ta3weem.com/ar/banks/central-bank-of-egypt-cbe";
const QIIB_URL = "https://qiib.com.qa/Tools/Exchange";

async function page(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; RaseedRates/1.0)", "Accept-Language": "en,ar;q=0.8" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return await res.text();
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const errors: string[] = [];
  const attempt = async <T>(label: string, run: () => Promise<T | null>): Promise<T | null> => {
    try {
      const value = await run();
      if (value === null) errors.push(`${label}: no usable rate found on the page`);
      return value;
    } catch (e) {
      errors.push(`${label}: ${e instanceof Error ? e.message : "failed"}`);
      return null;
    }
  };

  const [banks, cbe, qiib] = await Promise.all([
    attempt("egypt_banks", async () => {
      const list = parseBankTable(await page(BANKS_URL));
      return list.length >= 3 ? list : null;
    }),
    attempt("cbe", async () => parseCbeQatariRow(await page(CBE_URL))),
    attempt("qiib", async () => parseQiibEgp(await page(QIIB_URL))),
  ]);

  return new Response(
    JSON.stringify({
      fetchedAt: new Date().toISOString(),
      banks: banks ?? [],
      cbe,
      dohaBank: qiib ? { name: "QIIB", egpPerQarSell: 1 / qiib.sellQarPerEgp, egpPerQarBuy: 1 / qiib.buyQarPerEgp } : null,
      errors,
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" } },
  );
});
