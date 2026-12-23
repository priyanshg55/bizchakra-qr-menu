
import { NextResponse } from "next/server";
import { google } from "googleapis";

export async function GET() {
  try {
    const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
    const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
    const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;

    if (!email || !privateKey || !spreadsheetId) {
      throw new Error("Google Sheets configuration is incomplete.");
    }

    const auth = new google.auth.JWT({
      email,
      key: privateKey,
      scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    });

    const sheets = google.sheets({
      version: "v4",
      auth,
    });

    const [menuResponse, categoriesResponse, settingsResponse] =
      await Promise.all([
        sheets.spreadsheets.values.get({
          spreadsheetId,
          range: "'Menu Items'!A:K",
        }),
        sheets.spreadsheets.values.get({
          spreadsheetId,
          range: "'Categories'!A:D",
        }),
        sheets.spreadsheets.values.get({
          spreadsheetId,
          range: "'Restaurant Settings'!A:B",
        }),
      ]);

    // Convert rows with column headers into objects.
    const toObjects = (rows: string[][] = []) => {
      if (rows.length < 2) return [];

      const headers = rows[0].map((header) =>
        String(header).trim().toLowerCase()
      );

      return rows.slice(1).map((row) =>
        Object.fromEntries(
          headers.map((header, index) => [
            header,
            row[index] ?? "",
          ])
        )
      );
    };

    // Convert the Restaurant Settings key-value rows into an object.
    const settingsRows = settingsResponse.data.values ?? [];

    const settings = Object.fromEntries(
      settingsRows
        .filter(
          (row) =>
            row[0] &&
            String(row[0]).trim().toLowerCase() !== "setting"
        )
        .map(([key, value]) => [
          String(key).trim().toLowerCase(),
          value ?? "",
        ])
    );

    return NextResponse.json({
      menuItems: toObjects(
        menuResponse.data.values as string[][] | undefined
      ),

      categories: toObjects(
        categoriesResponse.data.values as string[][] | undefined
      ),

      settings,
    });
  } catch (error) {
    console.error("Menu API error:", error);

    return NextResponse.json(
      {
        error: "Unable to load the restaurant menu.",
      },
      { status: 500 }
    );
  }
}
