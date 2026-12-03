import type { ExtraField } from "../types";

export type FormValues = {
  name: string;
  email: string;
  phone: string;
  message: string;
  consent: boolean;
  extra: Record<string, string>;
};

export type Errors = Record<string, string>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// 06 12 34 56 78 · 0612345678 · +33 6 12 34 56 78
const PHONE_FR = /^(?:(?:\+|00)33|0)\s?[1-9](?:[\s.-]?\d{2}){4}$/;

export function validate(v: FormValues, extraFields: ExtraField[] = []): Errors {
  const e: Errors = {};
  if (v.name.trim().length < 2) e.name = "Veuillez saisir votre nom.";
  if (!EMAIL.test(v.email.trim())) e.email = "Adresse e-mail invalide.";
  if (!PHONE_FR.test(v.phone.trim()))
    e.phone = "Numéro invalide (exemple : 06 12 34 56 78).";
  for (const f of extraFields) {
    if (f.required && !String(v.extra[f.name] ?? "").trim())
      e[`extra.${f.name}`] = "Ce champ est obligatoire.";
  }
  if (!v.consent) e.consent = "Vous devez accepter pour continuer.";
  return e;
}