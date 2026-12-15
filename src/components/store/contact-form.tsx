"use client";

import { useActionState, useState } from "react";
import { contactAction } from "@/app/actions/marketing";

export function ContactForm() {
  const [state, action, pending] = useActionState(contactAction, null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("Order question");
  const [message, setMessage] = useState("");
  const fieldError = (key: string) => state?.errors?.[key];

  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      <div>
        <label className="label mb-2 block" htmlFor="contact-name">Name</label>
        <input
          id="contact-name"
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
        <label className="label mb-2 block" htmlFor="contact-email">Email</label>
        <input
          id="contact-email"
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
      <div className="sm:col-span-2">
        <label className="label mb-2 block" htmlFor="contact-subject">Subject</label>
        <select
          id="contact-subject"
          name="subject"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          className="field"
        >
          {["Order question", "Club fitting", "Returns & refunds", "Wholesale enquiry", "Something else"].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        {fieldError("subject") ? <p className="mt-1 text-xs text-red-600">{fieldError("subject")}</p> : null}
      </div>
      <div className="sm:col-span-2">
        <label className="label mb-2 block" htmlFor="contact-message">Message</label>
        <textarea
          id="contact-message"
          name="message"
          rows={5}
          minLength={10}
          maxLength={2000}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className="field"
          required
          placeholder="How can we help?"
        />
        {fieldError("message") ? <p className="mt-1 text-xs text-red-600">{fieldError("message")}</p> : null}
      </div>
      {state ? (
        <p className={`sm:col-span-2 px-3 py-2 text-sm ${state.ok ? "bg-forest/10 text-forest" : "bg-red-50 text-red-700"}`}>
          {state.message}
        </p>
      ) : null}
      <button type="submit" disabled={pending} className="btn btn-primary sm:col-span-2 sm:w-auto sm:px-10">
        {pending ? "Sending…" : "Send message"}
      </button>
    </form>
  );
}
