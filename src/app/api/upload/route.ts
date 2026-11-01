import { NextResponse } from "next/server";
import { uploadToImageKit } from "@/lib/imagekit";
import { getCurrentUser } from "@/lib/auth";

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user || (user.role !== "admin" && user.role !== "staff")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get("file");
    const folder = String(formData.get("folder") || "/uploads");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }

    const result = await uploadToImageKit(file, {
      folder,
      fileName: file.name,
    });

    let finalUrl = result.url;
    if (folder.includes("product")) {
      finalUrl = finalUrl.replace(/(ik\.imagekit\.io\/[^/]+)\/(.+)/, "$1/tr:w-800,h-800,cm-pad_resize,bg-FFFFFF:w-1000,h-1000,cm-pad_resize,bg-FFFFFF/$2");
    } else if (folder.includes("categor")) {
      finalUrl = finalUrl.replace(/(ik\.imagekit\.io\/[^/]+)\/(.+)/, "$1/tr:w-800,h-1000,c-maintain_ratio,fo-auto/$2");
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
