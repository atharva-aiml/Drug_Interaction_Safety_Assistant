import { buildPrescriptionMessage, NoMedicationsFoundError, normalizeMedicationNames } from "../domain/prescriptionMessage.js";
import {
  MedicationExtractorPort,
  PrescriptionParsingError,
  PrescriptionTextExtractorPort,
} from "./ports.js";

export interface ParsePrescriptionDeps {
  textExtractor: PrescriptionTextExtractorPort;
  medicationExtractor: MedicationExtractorPort;
}

export interface ParsedPrescription {
  medications: string[];
  /** The sentence to hand to the SAME chat pipeline (`POST /chat-sessions/:id/messages`) that free-text and the structured form already use — no separate risk-check path for this module. */
  message: string;
}

/**
 * Parses an uploaded prescription (PDF) into the medication names it lists.
 *
 * Deliberately does NOT call `checkRisks`/Cypher itself: the actual
 * interaction/allergy/contraindication risk check (and the Groq-composed,
 * grounded answer) happens exactly once in the codebase, in
 * `assistant`'s `runTurn` -> `risk-check`'s `checkRisks`. This use case's
 * only job is turning "here's a PDF" into "here's the same kind of sentence
 * a typed message would be", per the module's design note above.
 */
export async function parsePrescription(
  fileBuffer: Buffer,
  deps: ParsePrescriptionDeps
): Promise<ParsedPrescription> {
  let text: string;
  try {
    text = await deps.textExtractor.extractText(fileBuffer);
  } catch (err) {
    // The parser's own message (pdf.js internals) is kept as `cause` for the
    // server log only — never shown to the user.
    throw new PrescriptionParsingError("We couldn't read this file as a PDF. Please upload a text-based (not scanned) PDF prescription.", { cause: err });
  }

  if (!text.trim()) {
    throw new NoMedicationsFoundError();
  }

  let extracted: string[];
  try {
    extracted = await deps.medicationExtractor.extractMedications(text);
  } catch (err) {
    // The LLM provider's error (status codes, API-key rotation details) stays
    // in `cause` for the server log only.
    throw new PrescriptionParsingError("We couldn't read the medications from this prescription right now. Please try again in a moment.", { cause: err });
  }

  const medications = normalizeMedicationNames(extracted);
  if (medications.length === 0) {
    throw new NoMedicationsFoundError();
  }

  return { medications, message: buildPrescriptionMessage(medications) };
}
