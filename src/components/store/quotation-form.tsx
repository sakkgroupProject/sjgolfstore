"use client";

import Image from "next/image";
import { useActionState, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { contactAction } from "@/app/actions/marketing";
import { ImageKitUploadButton } from "@/components/admin/imagekit-upload";

const PRODUCT_TYPES = [
  { id: "Caps", label: "Caps", minQty: 50 },
  { id: "Golf Balls", label: "Golf Balls", minQty: 100 },
  { id: "Bucket Hats", label: "Bucket Hats", minQty: 50 },
  { id: "Kick Back", label: "Kick Back", minQty: 10 },
  { id: "Head Covers", label: "Head Covers", minQty: 10 },
  { id: "Iron Covers", label: "Iron Covers", minQty: 10 },
  { id: "Putter Covers", label: "Putter Covers", minQty: 10 },
];

function QuotationFormInner() {
  const searchParams = useSearchParams();
  const typeParam = searchParams.get("type")?.trim() ?? "";
  const modelParam = searchParams.get("model")?.trim() ?? "";
  const imageParam = searchParams.get("image")?.trim() ?? "";
  const matchedKnown = typeParam
    ? PRODUCT_TYPES.find((t) => t.id.toLowerCase() === typeParam.toLowerCase())
    : null;

  const [state, action, pending] = useActionState(contactAction, null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [productType, setProductType] = useState(
    matchedKnown ? matchedKnown.id : typeParam || PRODUCT_TYPES[0].id,
  );
  const [quantity, setQuantity] = useState<number | "">(
    matchedKnown ? matchedKnown.minQty : 10,
  );
  const [model, setModel] = useState(modelParam);
  const [color, setColor] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [isLocked] = useState(Boolean(typeParam));

  const selectedType = PRODUCT_TYPES.find((t) => t.id === productType) ?? {
    id: productType,
    label: productType,
    minQty: 10,
  };

  const optionsList = PRODUCT_TYPES.some((t) => t.id === productType)
    ? PRODUCT_TYPES
    : [{ id: productType, label: productType, minQty: 10 }, ...PRODUCT_TYPES];

  const compiledMessage = [
    `Quantity: ${quantity}`,
    `Model: ${model}`,
    `Color: ${color}`,
    `Logo URL: ${logoUrl || "No logo uploaded"}`,
    `Additional Notes: ${notes}`,
  ]
    .join("\n")
    .slice(0, 1950);

  const fieldError = (key: string) => state?.errors?.[key];

  return (
    <div className="flex flex-col gap-8">
      {imageParam && model ? (
        <div className="flex items-center gap-5 rounded-xl border border-forest/10 bg-forest/5 p-4 shadow-sm">
          <div className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-white">
            <Image src={imageParam} alt={model} fill sizes="64px" className="object-contain p-1" />
          </div>
          <div>
            <p className="text-xs uppercase tracking-widest text-ink-soft">Requesting bulk quote for</p>
            <h3 className="mt-0.5 text-xl font-medium text-forest">{model}</h3>
          </div>
        </div>
      ) : null}

      <form action={action} className="grid gap-6 sm:grid-cols-2">
        {/* Always submit subject even when select is locked */}
        <input type="hidden" name="subject" value={`Quotation: ${productType}`.slice(0, 120)} />
        <input type="hidden" name="message" value={compiledMessage} />

        <div>
          <label className="label mb-2 block" htmlFor="quote-name">Full Name</label>
          <input
            id="quote-name"
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="field"
            autoComplete="name"
            required
            maxLength={80}
          />
          {fieldError("name") ? <p className="mt-1 text-xs text-red-600">{fieldError("name")}</p> : null}
        </div>
        <div>
          <label className="label mb-2 block" htmlFor="quote-email">Email Address</label>
          <input
            id="quote-email"
            name="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="field"
            autoComplete="email"
            required
            maxLength={160}
          />
          {fieldError("email") ? <p className="mt-1 text-xs text-red-600">{fieldError("email")}</p> : null}
        </div>

        <div>
          <label className="label mb-2 block" htmlFor="quote-type">Product Type</label>
          <select
            id="quote-type"
            disabled={isLocked}
            value={productType}
            onChange={(e) => {
              const nextVal = e.target.value;
              setProductType(nextVal);
              const nextMin = PRODUCT_TYPES.find((t) => t.id === nextVal)?.minQty ?? 10;
              if (Number(quantity) < nextMin) setQuantity(nextMin);
            }}
            className={`field ${isLocked ? "cursor-not-allowed bg-gray-50 text-ink-soft" : "bg-white"}`}
          >
            {optionsList.map((t) => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="label mb-2 block" htmlFor="quote-qty">
            Quantity <span className="font-normal text-xs text-ink-soft">(Min: {selectedType.minQty})</span>
          </label>
          <input
            id="quote-qty"
            type="number"
            min={selectedType.minQty}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value === "" ? "" : Number(e.target.value))}
            className="field"
            required
          />
          {quantity !== "" && Number(quantity) < selectedType.minQty ? (
            <p className="mt-1 text-xs text-red-600">Minimum quantity for {selectedType.label} is {selectedType.minQty}.</p>
          ) : null}
        </div>

        <div>
          <label className="label mb-2 block" htmlFor="quote-model">Model / Style</label>
          <input
            id="quote-model"
            required
            maxLength={120}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            type="text"
            className="field"
            placeholder="e.g. Blade, Mallet"
          />
        </div>

        <div>
          <label className="label mb-2 block" htmlFor="quote-color">Color Preferences</label>
          <select
            id="quote-color"
            required
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="field bg-white"
          >
            <option value="" disabled>Select a color</option>
            <option value="White">White</option>
            <option value="Black">Black</option>
            <option value="Navy">Navy</option>
            <option value="Red">Red</option>
            <option value="Yellow">Yellow</option>
            <option value="Green">Green</option>
            <option value="Custom">Custom / Multiple (Specify in Notes)</option>
          </select>
        </div>

        <div className="sm:col-span-2">
          <span className="label mb-2 block">Club / Event Logo Upload</span>
          <div
            className={`flex min-h-[140px] w-full flex-col items-center justify-center rounded-lg border-2 border-dashed border-[#d9ddd9] bg-[#f8faf8] p-6 text-center transition hover:bg-[#f1f4f1] ${logoUrl ? "" : "cursor-pointer"}`}
            onClick={(e) => {
              if (!logoUrl) {
                const btn = e.currentTarget.querySelector("button");
                if (btn && e.target !== btn) btn.click();
              }
            }}
          >
            {logoUrl ? (
              <div className="flex flex-col items-center gap-3">
                <div className="relative h-20 w-32">
                  <Image src={logoUrl} alt="Uploaded logo preview" fill sizes="128px" unoptimized className="object-contain" />
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-medium text-forest">Logo uploaded successfully!</span>
                  <button type="button" onClick={() => setLogoUrl(null)} className="text-xs text-red-500 hover:underline">
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <>
                <svg className="mb-3 h-8 w-8 text-ink-soft opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                </svg>
                <p className="mb-4 text-sm text-ink-soft">Upload your club or event logo in high resolution (PNG, JPG, WEBP)</p>
                <ImageKitUploadButton
                  targetName="logoUpload"
                  buttonLabel="Select Logo File"
                  folder="/custom-orders"
                  endpoint="/api/upload/quote-logo"
                  onUrlsUploaded={(urls) => setLogoUrl(urls[0] ?? null)}
                />
              </>
            )}
          </div>
        </div>

        <div className="sm:col-span-2">
          <label className="label mb-2 block" htmlFor="quote-notes">Additional Notes</label>
          <textarea
            id="quote-notes"
            rows={3}
            maxLength={1200}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="field"
            placeholder="Any extra details?"
          />
          {fieldError("message") ? <p className="mt-1 text-xs text-red-600">{fieldError("message")}</p> : null}
        </div>

        {state ? (
          <p className={`sm:col-span-2 px-3 py-2 text-sm ${state.ok ? "bg-forest/10 text-forest" : "bg-red-50 text-red-700"}`}>
            {state.message}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={pending || quantity === "" || Number(quantity) < selectedType.minQty}
          className="btn btn-dark sm:col-span-2 sm:w-auto sm:px-10"
        >
          {pending ? "Submitting..." : "Request Quotation"}
        </button>
      </form>
    </div>
  );
}

export function QuotationForm() {
  return (
    <Suspense fallback={<div className="p-10 text-center text-sm text-ink-soft">Loading form...</div>}>
      <QuotationFormInner />
    </Suspense>
  );
}
