import { NextResponse } from "next/server";
import { uploadToImageKit } from "@/lib/imagekit";
import { requireStaff } from "@/lib/auth";

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]);
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

export async function POST(request: Request) {
  try {
    const user = await requireStaff();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get("file");
    const rawFolder = String(formData.get("folder") || "/uploads");
    const folder = rawFolder.replace(/\.\./g, "").replace(/[^a-zA-Z0-9/_-]/g, "");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }
    if (!ALLOWED_MIME.has(file.type)) {
      return NextResponse.json({ error: "Unsupported file type. Upload PNG, JPG, WEBP, or AVIF." }, { status: 400 });
    }
    if (file.size <= 0 || file.size > MAX_BYTES) {
      return NextResponse.json({ error: "File size must be between 1 byte and 10 MB." }, { status: 400 });
    }

    const result = await uploadToImageKit(file, {
      folder: folder || "/uploads",
      fileName: file.name,
    });

    let finalUrl = result.url;
    if (folder.includes("product")) {
      finalUrl = finalUrl.replace(
        /(ik\.imagekit\.io\/[^/]+)\/(.+)/,
        "$1/tr:w-1000,h-1000,cm-pad_resize,bg-FFFFFF/$2",
      );
    } else if (folder.includes("categor")) {
      finalUrl = finalUrl.replace(
        /(ik\.imagekit\.io\/[^/]+)\/(.+)/,
        "$1/tr:w-800,h-1000,c-maintain_ratio,fo-auto/$2",
      );
    }

    return NextResponse.json({
      ok: true,
      url: finalUrl,
      fileId: result.fileId,
      name: result.name,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Image upload failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
