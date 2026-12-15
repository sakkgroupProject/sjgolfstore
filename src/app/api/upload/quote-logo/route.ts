import { NextResponse } from "next/server";
import { uploadToImageKit } from "@/lib/imagekit";
import { getCurrentUser, rateLimit } from "@/lib/auth";

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Please sign in to upload a logo." }, { status: 401 });
    }

    const limit = await rateLimit(`quote-logo:${user.id}`, 10, 3600);
    if (!limit.ok) {
      return NextResponse.json({ error: "Upload limit reached. Try again later." }, { status: 429 });
    }

    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }
    if (!ALLOWED_MIME.has(file.type)) {
      return NextResponse.json({ error: "Unsupported format. Upload PNG, JPG, or WEBP." }, { status: 400 });
    }
    if (file.size <= 0 || file.size > MAX_BYTES) {
      return NextResponse.json({ error: "Logo must be under 5 MB." }, { status: 400 });
    }

    const result = await uploadToImageKit(file, {
      folder: "/custom-orders",
      fileName: file.name,
    });

    return NextResponse.json({
      ok: true,
      url: result.url,
      fileId: result.fileId,
      name: result.name,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Logo upload failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
