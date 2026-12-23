
import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { google } from "googleapis";

export const runtime = "nodejs";

const MAX_DISTINCT_ITEMS = 20;
const MAX_TOTAL_QUANTITY = 50;
const MAX_ORDER_TOTAL = 100_000;
const IDEMPOTENCY_TTL_SECONDS = 86_400;

type OrderItemInput = { product_id: string; quantity: number };

type OrderBody = {
  customer_name: string;
  whatsapp_number: string;
  order_type: "dine-in" | "takeaway";
  table_number?: string;
  special_instructions?: string;
  whatsapp_updates_opt_in?: boolean;
  items: OrderItemInput[];
};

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

  if (!response.ok) throw new Error("Redis request failed");

  const result = (await response.json()) as {
    result?: T;
    error?: string;
  };

  if (result.error) throw new Error("Redis command failed");

  return result.result as T;
}

async function enforceRateLimit(request: Request) {
  const forwarded =
    request.headers.get("x-nf-client-connection-ip") ||
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";

  const ipHash = createHash("sha256")
    .update(forwarded)
    .digest("hex")
    .slice(0, 32);

  const key = `bizchakra:orders:${ipHash}:${Math.floor(
    Date.now() / 600_000
  )}`;

  const script = `
    local n = redis.call('INCR', KEYS[1]);
    if n == 1 then
      redis.call('EXPIRE', KEYS[1], ARGV[1]);
    end;
    return n
  `;

  const count = await redisCommand<number>([
    "EVAL",
    script,
    "1",
    key,
    "600",
  ]);

  return count <= 8;
}

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    }
  );
}

function cleanText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return "";

  return value
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .trim()
    .slice(0, maxLength);
}

function normalizeHeader(value: unknown) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function makeCells(values: unknown[]) {
  return values.map((value) => {
    if (typeof value === "number" && Number.isFinite(value)) {
      return {
        userEnteredValue: { numberValue: value },
      };
    }

    if (typeof value === "boolean") {
      return {
        userEnteredValue: { boolValue: value },
      };
    }

    return {
      userEnteredValue: {
        stringValue: String(value ?? ""),
      },
    };
  });
}

function rowFromHeaders(
  headers: unknown[],
  values: Record<string, unknown>,
  aliases: Record<string, string[]>
) {
  const normalized = headers.map(normalizeHeader);

  return normalized.map((header) => {
    const field = Object.keys(aliases).find((key) =>
      aliases[key].includes(header)
    );

    return field ? values[field] ?? "" : "";
  });
}

function hasRequiredHeaders(
  headers: unknown[],
  aliases: Record<string, string[]>,
  required: string[]
) {
  const normalized = new Set(headers.map(normalizeHeader));

  return required.every((field) =>
    aliases[field].some((alias) => normalized.has(alias))
  );
}

const ORDER_ALIASES: Record<string, string[]> = {
  order_id: ["orderid"],
  created_at: ["createdat", "orderdate", "datetime", "timestamp"],
  customer_name: ["customername", "name"],
  whatsapp_number: ["whatsappnumber", "phone", "phonenumber"],
  order_type: ["ordertype"],
  table_number: ["tablenumber", "table"],
  special_instructions: ["specialinstructions", "instructions"],
  whatsapp_updates_opt_in: ["whatsappupdatesoptin", "updatesoptin"],
  order_total: ["ordertotal", "total", "totalamount"],
  payment_method: ["paymentmethod", "payment"],
  order_status: ["orderstatus", "status"],
};

const ITEM_ALIASES: Record<string, string[]> = {
  order_id: ["orderid"],
  product_id: ["productid", "itemid"],
  product_name: ["productname", "itemname"],
  quantity: ["quantity", "qty"],
  unit_price: ["unitprice", "price", "priceinr"],
  line_total: ["linetotal", "subtotal", "amount"],
};

export async function POST(request: Request) {
  let idempotencyKey = "";
  let reservationKey = "";
  let sheetWriteCompleted = false;

  try {
    // Validate browser request origin.
    const origin = request.headers.get("origin");

    if (
      origin &&
      new URL(origin).origin !== new URL(request.url).origin
    ) {
      return jsonError("Request origin is not allowed.", 403);
    }

    // Rate limiting.
    const allowed = await enforceRateLimit(request);

    if (!allowed) {
      return NextResponse.json(
        {
          error:
            "Too many order attempts. Please wait and try again.",
        },
        {
          status: 429,
          headers: {
            "Retry-After": "600",
            "Cache-Control": "no-store",
          },
        }
      );
    }

    // Validate idempotency key.
    idempotencyKey = cleanText(
      request.headers.get("idempotency-key"),
      100
    );

    if (!/^[a-zA-Z0-9-]{16,100}$/.test(idempotencyKey)) {
      return jsonError(
        "A valid order request key is required. Please refresh and try again.",
        400
      );
    }

    // Read and validate request body.
    const rawBody = await request.text();

    if (rawBody.length > 20_000) {
      return jsonError("Order request is too large.", 413);
    }

    let body: OrderBody;

    try {
      const parsed: unknown = JSON.parse(rawBody);

      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed)
      ) {
        return jsonError("Invalid order request.", 400);
      }

      body = parsed as OrderBody;
    } catch {
      return jsonError("Invalid order request.", 400);
    }

    const customerName = cleanText(body.customer_name, 100);

    const phoneDigits = cleanText(
      body.whatsapp_number,
      20
    ).replace(/\D/g, "");

    const orderType = body.order_type;
    const tableNumber = cleanText(body.table_number, 20);
    const instructions = cleanText(
      body.special_instructions,
      500
    );

    const updatesOptIn =
      body.whatsapp_updates_opt_in === true;

    if (customerName.length < 2) {
      return jsonError("Please enter a valid name.", 400);
    }

    if (
      !(
        phoneDigits.length === 10 ||
        (phoneDigits.length === 12 &&
          phoneDigits.startsWith("91"))
      )
    ) {
      return jsonError(
        "Please enter a valid Indian WhatsApp number.",
        400
      );
    }

    if (
      orderType !== "dine-in" &&
      orderType !== "takeaway"
    ) {
      return jsonError("Invalid order type.", 400);
    }

    if (orderType === "dine-in" && !tableNumber) {
      return jsonError(
        "Table number is required for dine-in orders.",
        400
      );
    }

    if (
      !Array.isArray(body.items) ||
      body.items.length < 1 ||
      body.items.length > MAX_DISTINCT_ITEMS
    ) {
      return jsonError(
        `Choose between 1 and ${MAX_DISTINCT_ITEMS} different menu items.`,
        400
      );
    }

    // Validate cart items.
    const requestedItems: OrderItemInput[] = [];
    const seenIds = new Set<string>();

    let totalQuantity = 0;

    for (const item of body.items) {
      const productId = cleanText(item?.product_id, 100);
      const quantity = item?.quantity;

      if (
        !productId ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 20
      ) {
        return jsonError(
          "One or more order items are invalid.",
          400
        );
      }

      if (seenIds.has(productId)) {
        return jsonError(
          "Duplicate menu items were submitted.",
          400
        );
      }

      seenIds.add(productId);
      totalQuantity += quantity;

      requestedItems.push({
        product_id: productId,
        quantity,
      });
    }

    if (totalQuantity > MAX_TOTAL_QUANTITY) {
      return jsonError(
        `An order cannot contain more than ${MAX_TOTAL_QUANTITY} items in total.`,
        400
      );
    }

    // Google Sheets credentials.
    const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;

    const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(
      /\\n/g,
      "\n"
    );

    const spreadsheetId =
      process.env.GOOGLE_SPREADSHEET_ID;

    if (!email || !privateKey || !spreadsheetId) {
      return jsonError(
        "Order service is not configured.",
        503
      );
    }

    // Reserve idempotency key in Redis.
    reservationKey = `bizchakra:idempotency:${createHash(
      "sha256"
    )
      .update(idempotencyKey)
      .digest("hex")}`;

    const reserved = await redisCommand<string | null>([
      "SET",
      reservationKey,
      "PENDING",
      "NX",
      "EX",
      String(IDEMPOTENCY_TTL_SECONDS),
    ]);

    if (reserved !== "OK") {
      const previous = await redisCommand<string | null>([
        "GET",
        reservationKey,
      ]);

      if (previous && previous !== "PENDING") {
        try {
          return NextResponse.json(
            JSON.parse(previous),
            {
              status: 200,
              headers: {
                "Cache-Control": "no-store",
                "Idempotent-Replay": "true",
              },
            }
          );
        } catch {
          return jsonError(
            "This order request is already being processed. Please wait.",
            409
          );
        }
      }

      return jsonError(
        "This order request is already being processed. Please wait.",
        409
      );
    }

    // Connect to Google Sheets.
    const auth = new google.auth.JWT({
      email,
      key: privateKey,
      scopes: [
        "https://www.googleapis.com/auth/spreadsheets",
      ],
    });

    const sheets = google.sheets({
      version: "v4",
      auth,
    });

    const [
      menuResponse,
      headerResponse,
      spreadsheetMeta,
    ] = await Promise.all([
      sheets.spreadsheets.values.get({
        spreadsheetId,
        range: "'Menu Items'!A:K",
      }),

      sheets.spreadsheets.values.batchGet({
        spreadsheetId,
        ranges: [
          "'Orders'!1:1",
          "'Order Items'!1:1",
        ],
      }),

      sheets.spreadsheets.get({
        spreadsheetId,
        fields: "sheets.properties(sheetId,title)",
      }),
    ]);

    // Read menu data.
    const menuRows = (menuResponse.data.values ??
      []) as unknown[][];

    if (menuRows.length < 2) {
      await redisCommand(["DEL", reservationKey]);

      return jsonError(
        "The menu is currently unavailable for ordering.",
        409
      );
    }

    const menuHeaders = menuRows[0].map(normalizeHeader);

    const columnIndex = (name: string) =>
      menuHeaders.indexOf(normalizeHeader(name));

    const idIndex = columnIndex("product_id");
    const nameIndex = columnIndex("product_name");
    const priceIndex = columnIndex("price_inr");
    const availableIndex = columnIndex("available");

    if (
      [idIndex, nameIndex, priceIndex, availableIndex].some(
        (index) => index < 0
      )
    ) {
      throw new Error("Menu sheet headers are invalid");
    }

    const menuById = new Map<
      string,
      {
        name: string;
        price: number;
        available: boolean;
      }
    >();

    for (const row of menuRows.slice(1)) {
      const id = String(row[idIndex] ?? "").trim();

      if (!id) continue;

      const rawPrice = String(
        row[priceIndex] ?? ""
      ).trim();

      const price =
        rawPrice === "" ? NaN : Number(rawPrice);

      menuById.set(id, {
        name: String(row[nameIndex] ?? "").trim(),
        price,
        available:
          String(row[availableIndex] ?? "")
            .trim()
            .toUpperCase() === "TRUE",
      });
    }

    // Verify availability and calculate prices server-side.
    const pricedItems = [] as Array<{
      product_id: string;
      product_name: string;
      quantity: number;
      unit_price: number;
      line_total: number;
    }>;

    let orderTotal = 0;

    for (const requested of requestedItems) {
      const product = menuById.get(
        requested.product_id
      );

      if (!product || !product.available) {
        await redisCommand(["DEL", reservationKey]);

        return jsonError(
          "One or more selected items are no longer available. Please refresh the menu.",
          409
        );
      }

      if (
        !product.name ||
        !Number.isFinite(product.price) ||
        product.price < 0 ||
        product.price > MAX_ORDER_TOTAL
      ) {
        throw new Error(
          "Menu contains an invalid price or product name"
        );
      }

      const lineTotal =
        Math.round(
          product.price * requested.quantity * 100
        ) / 100;

      orderTotal += lineTotal;

      pricedItems.push({
        product_id: requested.product_id,
        product_name: product.name,
        quantity: requested.quantity,
        unit_price: product.price,
        line_total: lineTotal,
      });
    }

    orderTotal = Math.round(orderTotal * 100) / 100;

    if (
      !Number.isFinite(orderTotal) ||
      orderTotal <= 0 ||
      orderTotal > MAX_ORDER_TOTAL
    ) {
      await redisCommand(["DEL", reservationKey]);

      return jsonError(
        `Order total must be between ₹0.01 and ₹${MAX_ORDER_TOTAL.toLocaleString(
          "en-IN"
        )}.`,
        400
      );
    }

    // Validate Orders and Order Items headers.
    const ordersHeaders = (
      headerResponse.data.valueRanges?.[0]?.values?.[0] ??
      []
    ) as unknown[];

    const itemsHeaders = (
      headerResponse.data.valueRanges?.[1]?.values?.[0] ??
      []
    ) as unknown[];

    const requiredOrderFields = [
      "order_id",
      "created_at",
      "customer_name",
      "whatsapp_number",
      "order_type",
      "order_total",
      "payment_method",
      "order_status",
    ];

    const requiredItemFields = [
      "order_id",
      "product_id",
      "product_name",
      "quantity",
      "unit_price",
      "line_total",
    ];

    if (
      !hasRequiredHeaders(
        ordersHeaders,
        ORDER_ALIASES,
        requiredOrderFields
      ) ||
      !hasRequiredHeaders(
        itemsHeaders,
        ITEM_ALIASES,
        requiredItemFields
      )
    ) {
      throw new Error(
        "Order sheet headers do not match the required schema"
      );
    }

    // Generate order ID.
    const orderId = `BZ-${new Date()
      .toISOString()
      .slice(0, 10)
      .replace(/-/g, "")}-${randomUUID()
      .slice(0, 6)
      .toUpperCase()}`;

    const createdAt = new Date().toISOString();

    // Prepare main order row.
    const orderValues = rowFromHeaders(
      ordersHeaders,
      {
        order_id: orderId,
        created_at: createdAt,
        customer_name: customerName,
        whatsapp_number: phoneDigits,
        order_type: orderType,
        table_number:
          orderType === "dine-in" ? tableNumber : "",
        special_instructions: instructions,
        whatsapp_updates_opt_in: updatesOptIn,
        order_total: orderTotal,
        payment_method: "Cash",
        order_status: "New",
      },
      ORDER_ALIASES
    );

    // Prepare order item rows.
    const itemRows = pricedItems.map((item) =>
      rowFromHeaders(
        itemsHeaders,
        {
          order_id: orderId,
          product_id: item.product_id,
          product_name: item.product_name,
          quantity: item.quantity,
          unit_price: item.unit_price,
          line_total: item.line_total,
        },
        ITEM_ALIASES
      )
    );

    // Find sheet IDs.
    const sheetProperties =
      spreadsheetMeta.data.sheets ?? [];

    const ordersSheetId = sheetProperties.find(
      (sheet) =>
        sheet.properties?.title === "Orders"
    )?.properties?.sheetId;

    const itemsSheetId = sheetProperties.find(
      (sheet) =>
        sheet.properties?.title === "Order Items"
    )?.properties?.sheetId;

    if (
      ordersSheetId === undefined ||
      itemsSheetId === undefined
    ) {
      throw new Error("Order sheets are missing");
    }

    // Write order and its items in one batch request.
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            appendCells: {
              sheetId: ordersSheetId,
              rows: [
                {
                  values: makeCells(orderValues),
                },
              ],
              fields: "userEnteredValue",
            },
          },
          {
            appendCells: {
              sheetId: itemsSheetId,
              rows: itemRows.map((row) => ({
                values: makeCells(row),
              })),
              fields: "userEnteredValue",
            },
          },
        ],
      },
    });

    sheetWriteCompleted = true;

    // Store successful result for duplicate request protection.
    const result = {
      order_id: orderId,
      order_total: orderTotal,
      payment_method: "Cash",
      message: "Your order has been placed successfully.",
    };

    await redisCommand([
      "SET",
      reservationKey,
      JSON.stringify(result),
      "EX",
      String(IDEMPOTENCY_TTL_SECONDS),
    ]);

    return NextResponse.json(result, {
      status: 201,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    // If Sheets was written but Redis failed, keep PENDING
    // to prevent duplicate orders on a retry.
    if (reservationKey && !sheetWriteCompleted) {
      try {
        await redisCommand(["DEL", reservationKey]);
      } catch {
        // Best-effort cleanup.
      }
    }

    console.error("Order API request failed.");

    return jsonError(
      "Unable to place your order right now. Please try again shortly.",
      503
    );
  }
}
