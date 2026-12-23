import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { google } from "googleapis";

export const runtime = "nodejs";

const PUBLIC_SETTING_KEYS = new Set([
  "restaurant_name",
  "slug",
  "logo_url",
  "currency",
  "currency_symbol",
  "primary_color",
  "accent_color",
  "phone",
  "address",
  "menu_status",
  "menu_notice",
]);

async function redisCommand<T = unknown>(command: unknown[]): Promise<T> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("Rate limiter is not configured");

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
  });

  if (!response.ok) throw new Error("Rate limiter request failed");
  const result = (await response.json()) as { result?: T; error?: string };
  if (result.error) throw new Error("Rate limiter command failed");
  return result.result as T;
}

async function enforceRateLimit(request: Request) {
  const forwarded = request.headers.get("x-nf-client-connection-ip")
    || request.headers.get("x-real-ip")
    || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || "unknown";
  const ipHash = createHash("sha256").update(forwarded).digest("hex").slice(0, 32);
  const key = `bizchakra:menu:${ipHash}:${Math.floor(Date.now() / 60_000)}`;
  const script = `local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; return n`;
  const count = await redisCommand<number>(["EVAL", script, "1", key, "120"]);
  return count <= 120;
}

function rowsToObjects(rows: unknown[][] = []) {
  if (rows.length < 2) return [];
  const headers = rows[0].map((header) => String(header ?? "").trim().toLowerCase());
  return rows.slice(1).map((row) =>
    Object.fromEntries(headers.map((header, index) => [header, String(row[index] ?? "")]))
  );
}

export async function GET(request: Request) {
  try {
    const allowed = await enforceRateLimit(request);
    if (!allowed) {
      return NextResponse.json(
        { error: "Too many menu requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" } }
      );
    }

    const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
    const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
    const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;

    if (!email || !privateKey || !spreadsheetId) {
      return NextResponse.json(
        { error: "Menu service is not configured." },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    const auth = new google.auth.JWT({
      email,
      key: privateKey,
      scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    });
    const sheets = google.sheets({ version: "v4", auth });

    const [menuResponse, categoriesResponse, settingsResponse] = await Promise.all([
      sheets.spreadsheets.values.get({ spreadsheetId, range: "'Menu Items'!A:K" }),
      sheets.spreadsheets.values.get({ spreadsheetId, range: "'Categories'!A:D" }),
      sheets.spreadsheets.values.get({ spreadsheetId, range: "'Restaurant Settings'!A:B" }),
    ]);

    const settingsRows = (settingsResponse.data.values ?? []) as unknown[][];
    const settings = Object.fromEntries(
      settingsRows
        .filter((row) => row[0] && String(row[0]).trim().toLowerCase() !== "setting")
        .map(([key, value]) => [String(key).trim().toLowerCase(), String(value ?? "")])
        .filter(([key]) => PUBLIC_SETTING_KEYS.has(String(key)))
    );

    return NextResponse.json(
      {
        menuItems: rowsToObjects(menuResponse.data.values as unknown[][] | undefined),
        categories: rowsToObjects(categoriesResponse.data.values as unknown[][] | undefined),
        settings,
      },
      {
        headers: {
          // Public menu data only. Allows CDN caching and reduces Sheets reads.
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "strict-origin-when-cross-origin",
        },
      }
    );
  } catch {
    // Do not log raw Google/Redis errors; they may contain sensitive metadata.
    console.error("Menu API request failed.");
    return NextResponse.json(
      { error: "Unable to load the restaurant menu." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
