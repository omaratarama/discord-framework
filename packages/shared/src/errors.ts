/** Extrae un mensaje legible de un valor lanzado, sin perder el objeto original. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
