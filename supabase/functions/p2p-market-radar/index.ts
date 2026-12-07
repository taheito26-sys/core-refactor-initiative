import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

/**
 * Qatar P2P market radar.
 *
 * Scans the green side of Binance P2P (merchant ads selling USDT), merges
 * multiple ads from the same merchant, and stores the top 15. Merchant
 * profiles are refreshed every 10 minutes; the ad ladder itself every minute.
 *
 * Deploy with verify_jwt = false (see supabase/config.toml): pg_cron calls it
 * without a session, and the data is public Binance market data.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const BASE = "https://p2p.binance.com/bapi/c2c/v2/friendly/c2c";
const PROFILE_TTL_MS = 10 * 60 * 1000;
const ONLINE_WITHIN_SECONDS = 180;
const KEEP_OFFERS_DAYS = 30;
const KEEP_ROLLUPS_DAYS = 90;
const MAX_MERCHANTS = 15;

type Any = any;

interface MarketConfig {
  fiat: string;
  asset: string;
}

const MARKETS: Record<string, MarketConfig> = {
  qatar: { fiat: "QAR", asset: "USDT" },
  egypt: { fiat: "EGP", asset: "USDT" },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const round = (value: number, digits = 4) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

async function fetchTopAds(market: string): Promise<Any[]> {
  const config = MARKETS[market] ?? MARKETS.qatar;
  const res = await fetch(`${BASE}/adv/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      fiat: config.fiat,
      page: 1,
      rows: 20,
      tradeType: "BUY",
      asset: config.asset,
      countries: [],
      proMerchantAds: false,
      shieldMerchantAds: false,
      publisherType: null,
      payTypes: [],
    }),
  });
  if (!res.ok) throw new Error(`Binance ad search ${res.status}`);
  const body = await res.json().catch(() => null);
  return Array.isArray(body?.data) ? body.data : [];
}

/**
 * One row per merchant. A merchant can hold several ads; stock is additive,
 * min/max and payment methods are unioned, and the 30-day order count belongs
 * to the merchant (so the largest value wins, never the sum).
 */
function normaliseOffers(rows: Any[]): Any[] {
  const byMerchant = new Map<string, Any>();

  for (const row of rows) {
    const adv = row?.adv ?? {};
    const advertiser = row?.advertiser ?? {};
    const price = num(adv.price);
    const userNo = String(advertiser.userNo ?? "").trim();
    if (!userNo || price === null || price <= 0) continue;

    const available = Math.max(0, num(adv.surplusAmount) ?? num(adv.tradableQuantity) ?? 0);
    const min = Math.max(0, num(adv.minSingleTransAmount) ?? 0);
    const max = Math.max(0, num(adv.maxSingleTransAmount) ?? 0);
    const monthOrders = Math.max(0, num(advertiser.monthOrderCount) ?? 0);
    const monthFinishRate = num(advertiser.monthFinishRate);
    const methods = Array.isArray(adv.tradeMethods)
      ? [...new Set(adv.tradeMethods.map((m: Any) => String(m?.tradeMethodName || m?.identifier || "")).filter(Boolean))]
      : [];

    const previous = byMerchant.get(userNo);
    if (!previous) {
      byMerchant.set(userNo, {
        userNo,
        advNo: String(adv.advNo ?? ""),
        nick: String(advertiser.nickName ?? ""),
        price,
        available,
        min,
        max,
        methods,
        monthOrders,
        monthFinishRate,
      });
      continue;
    }

    const cheaper = price < previous.price;
    byMerchant.set(userNo, {
      ...previous,
      advNo: cheaper ? String(adv.advNo ?? "") : previous.advNo,
      price: cheaper ? price : previous.price,
      available: previous.available + available,
      min: previous.min > 0 && min > 0 ? Math.min(previous.min, min) : previous.min || min,
      max: Math.max(previous.max, max),
      methods: [...new Set([...previous.methods, ...methods])],
      monthOrders: Math.max(previous.monthOrders, monthOrders),
      monthFinishRate: previous.monthFinishRate ?? monthFinishRate,
    });
  }

  return [...byMerchant.values()]
    .sort((a, b) => a.price - b.price || b.available - a.available || a.nick.localeCompare(b.nick))
    .slice(0, MAX_MERCHANTS)
    .map((offer, index) => ({ ...offer, rank: index + 1 }));
}

function summarize(offers: Any[]) {
  if (offers.length === 0) {
    return {
      lowest: null, rank3: null, rank4: null, rank5: null, median: null,
      top5Avg: null, depth: 0, spreadPct: null, merchantCount: 0,
    };
  }
  const prices = offers.map((offer) => offer.price).sort((a, b) => a - b);
  const middle = Math.floor(prices.length / 2);
  const median = prices.length % 2 === 1
    ? prices[middle]
    : (prices[middle - 1] + prices[middle]) / 2;
  const top5 = prices.slice(0, 5);
  const lowest = prices[0];
  const highest = prices[prices.length - 1];

  return {
    lowest: round(lowest),
    rank3: prices[2] !== undefined ? round(prices[2]) : null,
    rank4: prices[3] !== undefined ? round(prices[3]) : null,
    rank5: prices[4] !== undefined ? round(prices[4]) : null,
    median: round(median),
    top5Avg: round(top5.reduce((sum, price) => sum + price, 0) / top5.length),
    depth: offers.reduce((sum, offer) => sum + Math.max(0, offer.available), 0),
    spreadPct: lowest > 0 ? round(((highest - lowest) / lowest) * 100) : null,
    merchantCount: offers.length,
  };
}

async function fetchProfile(userNo: string): Promise<Any | null> {
  try {
    const res = await fetch(`${BASE}/user/profile-and-ads-list?userNo=${encodeURIComponent(userNo)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    return body?.data?.userDetailVo ?? null;
  } catch {
    return null;
  }
}

function toProfile(userNo: string, detail: Any) {
  const stats = detail?.userStatsRet ?? {};
  const activeSeconds = num(detail?.activeTimeInSecond);
  const lastActive = num(detail?.lastActiveTime);
  const releaseSeconds = num(stats.avgReleaseTimeOfLatest30day);
  const registerDays = num(detail?.registerDays) ?? num(stats.registerDays);

  return {
    user_no: userNo,
    nick: String(detail?.nickName ?? ""),
    online: activeSeconds !== null && activeSeconds <= ONLINE_WITHIN_SECONDS,
    active_seconds: activeSeconds,
    last_active_at: lastActive && lastActive > 0 ? new Date(lastActive).toISOString() : null,
    total_orders: num(stats.completedOrderNum ?? detail?.orderCount),
    sell_orders: num(stats.completedSellOrderNum),
    buy_orders: num(stats.completedBuyOrderNum),
    month_orders: num(stats.completedOrderNumOfLatest30day ?? detail?.monthOrderCount),
    month_sell_orders: num(stats.completedSellOrderNumOfLatest30day),
    month_buy_orders: num(stats.completedBuyOrderNumOfLatest30day),
    finish_rate_30d: num(stats.finishRateLatest30day ?? detail?.monthFinishRate),
    avg_release_minutes: releaseSeconds !== null ? round(releaseSeconds / 60, 2) : null,
    register_days: registerDays,
    counterparties: num(stats.counterpartyCount),
    updated_at: new Date().toISOString(),
  };
}

function dohaDay(): string {
  // en-CA produces YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Qatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const body = await req.json().catch(() => ({}));
    const market = String(body?.market ?? "qatar").toLowerCase();
    if (!MARKETS[market]) return json({ ok: false, error: "Unknown market" }, 400);

    const db = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );

    const raw = await fetchTopAds(market);
    const offers = normaliseOffers(raw);
    if (offers.length === 0) return json({ ok: false, error: "Binance returned no ads" }, 502);
    const summary = summarize(offers);

    // Reuse profile rows younger than 10 minutes; refresh the rest in parallel.
    const { data: cachedProfiles } = await db
      .from("p2p_radar_profiles")
      .select("*")
      .in("user_no", offers.map((offer) => offer.userNo));
    const cached = new Map<string, Any>((cachedProfiles ?? []).map((profile: Any) => [profile.user_no, profile]));
    const now = Date.now();
    const stale = offers.filter((offer) => {
      const profile = cached.get(offer.userNo);
      return !profile?.updated_at || now - new Date(profile.updated_at).getTime() > PROFILE_TTL_MS;
    });

    const fetched = await Promise.allSettled(stale.map((offer) => fetchProfile(offer.userNo)));
    const profileRows: Any[] = [];
    stale.forEach((offer, index) => {
      const result = fetched[index];
      if (result.status === "fulfilled" && result.value) {
        profileRows.push(toProfile(offer.userNo, result.value));
      }
    });
    if (profileRows.length > 0) {
      const { error: profileError } = await db
        .from("p2p_radar_profiles")
        .upsert(profileRows, { onConflict: "user_no" });
      if (profileError) console.error("profile upsert failed", profileError.message);
      for (const profile of profileRows) cached.set(profile.user_no, profile);
    }

    const { data: scan, error: scanError } = await db
      .from("p2p_radar_scans")
      .insert({
        market,
        lowest: summary.lowest,
        rank3: summary.rank3,
        rank4: summary.rank4,
        rank5: summary.rank5,
        median: summary.median,
        top5_avg: summary.top5Avg,
        depth: summary.depth,
        spread_pct: summary.spreadPct,
        merchant_count: summary.merchantCount,
      })
      .select("id, scanned_at")
      .single();
    if (scanError || !scan) throw new Error(scanError?.message ?? "scan insert failed");

    const offerRows = offers.map((offer) => {
      const profile = cached.get(offer.userNo) ?? {};
      return {
        scan_id: scan.id,
        market,
        scanned_at: scan.scanned_at,
        rank: offer.rank,
        user_no: offer.userNo,
        adv_no: offer.advNo,
        nick: offer.nick,
        price: offer.price,
        available: offer.available,
        min_amount: offer.min,
        max_amount: offer.max,
        methods: offer.methods,
        month_orders: offer.monthOrders,
        month_finish_rate: offer.monthFinishRate,
        online: profile.online ?? null,
        active_seconds: profile.active_seconds ?? null,
        last_active_at: profile.last_active_at ?? null,
        total_orders: profile.total_orders ?? null,
        sell_orders: profile.sell_orders ?? null,
        buy_orders: profile.buy_orders ?? null,
        month_sell_orders: profile.month_sell_orders ?? null,
        month_buy_orders: profile.month_buy_orders ?? null,
        finish_rate_30d: profile.finish_rate_30d ?? null,
        avg_release_minutes: profile.avg_release_minutes ?? null,
        register_days: profile.register_days ?? null,
        counterparties: profile.counterparties ?? null,
        profile_updated_at: profile.updated_at ?? null,
      };
    });

    const { error: offersError } = await db.from("p2p_radar_offers").insert(offerRows);
    if (offersError) throw new Error(offersError.message);

    // Hourly rollup: one row per hour, overwritten with the latest scan.
    const hour = new Date();
    hour.setUTCMinutes(0, 0, 0);
    await db.from("p2p_radar_hourly").upsert({
      market,
      hour: hour.toISOString(),
      lowest: summary.lowest,
      rank3: summary.rank3,
      rank4: summary.rank4,
      rank5: summary.rank5,
      median: summary.median,
      top5_avg: summary.top5Avg,
      depth: summary.depth,
      spread_pct: summary.spreadPct,
      merchant_count: summary.merchantCount,
      samples: 1,
      updated_at: new Date().toISOString(),
    }, { onConflict: "market,hour" });

    // Daily per-merchant rollup, preserving the day's min/max price.
    const day = dohaDay();
    const { data: dailyRows } = await db
      .from("p2p_radar_merchant_daily")
      .select("user_no, min_price, max_price")
      .eq("market", market)
      .eq("day", day);
    const dailyByUser = new Map<string, Any>((dailyRows ?? []).map((row: Any) => [row.user_no, row]));
    const daily = offers.map((offer) => {
      const previous = dailyByUser.get(offer.userNo);
      return {
        market,
        user_no: offer.userNo,
        day,
        nick: offer.nick,
        last_price: offer.price,
        last_available: offer.available,
        min_price: previous?.min_price != null ? Math.min(Number(previous.min_price), offer.price) : offer.price,
        max_price: previous?.max_price != null ? Math.max(Number(previous.max_price), offer.price) : offer.price,
        month_orders: offer.monthOrders,
        total_orders: cached.get(offer.userNo)?.total_orders ?? null,
        scanned_at: scan.scanned_at,
      };
    });
    await db.from("p2p_radar_merchant_daily").upsert(daily, { onConflict: "market,user_no,day" });

    // Retention: raw offers 30 days, rollups 90 days.
    const offerCutoff = new Date(Date.now() - KEEP_OFFERS_DAYS * 86_400_000).toISOString();
    const rollupCutoff = new Date(Date.now() - KEEP_ROLLUPS_DAYS * 86_400_000).toISOString();
    await db.from("p2p_radar_offers").delete().lt("scanned_at", offerCutoff);
    await db.from("p2p_radar_scans").delete().lt("scanned_at", rollupCutoff);
    await db.from("p2p_radar_hourly").delete().lt("hour", rollupCutoff);
    await db.from("p2p_radar_merchant_daily").delete().lt("day", rollupCutoff.slice(0, 10));

    return json({
      ok: true,
      market,
      scannedAt: scan.scanned_at,
      summary,
      offers: offers.length,
      profilesRefreshed: profileRows.length,
    });
  } catch (error) {
    console.error("p2p-market-radar failed", error);
    return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500);
  }
});
