
import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { randomUUID } from "crypto";

type OrderItemInput = {
  product_id: string;
  quantity: number;
};

function cell(value: string | number | boolean) {
  if (typeof value === "number") {
    return { userEnteredValue: { numberValue: value } };
  }

  if (typeof value === "boolean") {
    return { userEnteredValue: { boolValue: value } };
  }

  return { userEnteredValue: { stringValue: value } };
}

function cleanText(value: unknown, maxLength: number) {
  return typeof value === "string"
    ? value.trim().slice(0, maxLength)
    : "";
}

export async function POST(request: NextRequest) {
  try {
    const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
    const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
    const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;

    if (!email || !privateKey || !spreadsheetId) {
      throw new Error("Google Sheets configuration is incomplete.");
    }

    const body = await request.json();

    const customerName = cleanText(body.customer_name, 100);
    const whatsappNumber = cleanText(body.whatsapp_number, 20);
    const orderType = cleanText(body.order_type, 20).toLowerCase();
    const tableNumber = cleanText(body.table_number, 20);
    const specialInstructions = cleanText(body.special_instructions, 500);
    const whatsappUpdatesOptIn = body.whatsapp_updates_opt_in === true;

    const phoneDigits = whatsappNumber.replace(/\D/g, "");
    const validPhone =
      /^\d{10}$/.test(phoneDigits) ||
      /^91\d{10}$/.test(phoneDigits);

    if (!customerName) {
      return NextResponse.json(
        { error: "Please enter your name." },
        { status: 400 }
      );
    }

    if (!validPhone) {
      return NextResponse.json(
        { error: "Please enter a valid WhatsApp number." },
        { status: 400 }
      );
    }

    if (orderType !== "dine-in" && orderType !== "takeaway") {
      return NextResponse.json(
        { error: "Please select dine-in or takeaway." },
        { status: 400 }
      );
    }

    if (orderType === "dine-in" && !tableNumber) {
      return NextResponse.json(
        { error: "Please enter your table number." },
        { status: 400 }
      );
    }

    const requestedItems = body.items as OrderItemInput[];

    if (
      !Array.isArray(requestedItems) ||
      requestedItems.length === 0 ||
      requestedItems.length > 50
    ) {
      return NextResponse.json(
        { error: "Your cart is empty or invalid." },
        { status: 400 }
      );
    }

    const quantities = new Map<string, number>();

    for (const item of requestedItems) {
      const productId = cleanText(item?.product_id, 100);
      const quantity = Number(item?.quantity);

      if (
        !productId ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 20
      ) {
        return NextResponse.json(
          { error: "One or more cart items are invalid." },
          { status: 400 }
        );
      }

      quantities.set(
        productId,
        (quantities.get(productId) || 0) + quantity
      );
    }

    for (const quantity of quantities.values()) {
      if (quantity > 20) {
        return NextResponse.json(
          { error: "Maximum quantity per item is 20." },
          { status: 400 }
        );
      }
    }

    const auth = new google.auth.JWT({
      email,
      key: privateKey,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });

    const sheets = google.sheets({
      version: "v4",
      auth,
    });

    // Read the current menu. Prices sent by the browser are never trusted.
    const menuResponse = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: "'Menu Items'!A:K",
    });

    const menuRows = menuResponse.data.values ?? [];

    if (menuRows.length < 2) {
      return NextResponse.json(
        { error: "The restaurant menu is currently unavailable." },
        { status: 503 }
      );
    }

    const headers = menuRows[0].map((header) =>
      String(header).trim().toLowerCase()
    );

    const column = (name: string) => headers.indexOf(name);

    const idIndex = column("product_id");
    const nameIndex = column("product_name");
    const priceIndex = column("price_inr");
    const availableIndex = column("available");

    if (
      idIndex < 0 ||
      nameIndex < 0 ||
      priceIndex < 0 ||
      availableIndex < 0
    ) {
      throw new Error("Menu Items sheet is missing required columns.");
    }

    const menuById = new Map<
      string,
      { name: string; price: number; available: boolean }
    >();

    for (const row of menuRows.slice(1)) {
      const id = String(row[idIndex] ?? "").trim();
      if (!id) continue;

      const price = Number(row[priceIndex] ?? 0);
      const available =
        String(row[availableIndex] ?? "").trim().toUpperCase() === "TRUE";

      menuById.set(id, {
        name: String(row[nameIndex] ?? "").trim(),
        price,
        available,
      });
    }

    const orderId = `BZ-${new Date()
      .toISOString()
      .slice(0, 10)
      .replace(/-/g, "")}-${randomUUID().slice(0, 6).toUpperCase()}`;

    const orderItems: {
      product_id: string;
      product_name: string;
      quantity: number;
      unit_price: number;
      line_total: number;
    }[] = [];

    let orderTotal = 0;

    for (const [productId, quantity] of quantities.entries()) {
      const product = menuById.get(productId);

      if (!product || !product.available) {
        return NextResponse.json(
          {
            error: "One or more items are no longer available. Please refresh your menu.",
          },
          { status: 409 }
        );
      }

      if (
        !product.name ||
        !Number.isFinite(product.price) ||
        product.price < 0
      ) {
        throw new Error(`Invalid menu data for product ${productId}.`);
      }

      const lineTotal = product.price * quantity;
      orderTotal += lineTotal;

      orderItems.push({
        product_id: productId,
        product_name: product.name,
        quantity,
        unit_price: product.price,
        line_total: lineTotal,
      });
    }

    const spreadsheet = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: "sheets.properties",
    });

    const sheetId = (title: string) =>
      spreadsheet.data.sheets?.find(
        (sheet) => sheet.properties?.title === title
      )?.properties?.sheetId;

    const ordersSheetId = sheetId("Orders");
    const orderItemsSheetId = sheetId("Order Items");

    if (ordersSheetId === undefined || orderItemsSheetId === undefined) {
      throw new Error(
        'Could not find the "Orders" or "Order Items" sheet. Check the tab names.'
      );
    }

    const orderDate = new Date().toISOString();

    const orderRow = [
      orderId,
      orderDate,
      customerName,
      whatsappNumber,
      orderType,
      orderType === "dine-in" ? tableNumber : "",
      orderTotal,
      "Cash",
      "Received",
      specialInstructions,
      whatsappUpdatesOptIn,
    ];

    const itemRows = orderItems.map((item) => [
      orderId,
      item.product_id,
      item.product_name,
      item.quantity,
      item.unit_price,
      item.line_total,
    ]);

    // Save both tabs in one Google Sheets batch request.
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            appendCells: {
              sheetId: ordersSheetId,
              rows: [
                {
                  values: orderRow.map((value) => cell(value)),
                },
              ],
              fields: "userEnteredValue",
            },
          },
          {
            appendCells: {
              sheetId: orderItemsSheetId,
              rows: itemRows.map((row) => ({
                values: row.map((value) => cell(value)),
              })),
              fields: "userEnteredValue",
            },
          },
        ],
      },
    });

    return NextResponse.json({
      success: true,
      order_id: orderId,
      order_total: orderTotal,
      payment_method: "Cash",
      message: "Your order has been received.",
    });
  } catch (error) {
    console.error("Order API error:", error);

    return NextResponse.json(
      {
        error: "We could not place your order. Please try again or contact the restaurant.",
      },
      { status: 500 }
    );
  }
}
