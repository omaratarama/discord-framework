/** Error base del paquete de métricas. */
export class MetricsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MetricsError';
  }
}

/** Nombre de métrica inválido (debe ser un slug con puntos: 'a.b.c'). */
export class MetricsNameError extends MetricsError {
  constructor(message: string) {
    super(message);
    this.name = 'MetricsNameError';
  }
}

/** Valor de etiqueta inválido: se exige un slug acotado para limitar cardinalidad. */
export class MetricsLabelError extends MetricsError {
  constructor(message: string) {
    super(message);
    this.name = 'MetricsLabelError';
  }
}

/** Se superó el número máximo de series distintas. */
export class MetricsCardinalityError extends MetricsError {
  constructor(message: string) {
    super(message);
    this.name = 'MetricsCardinalityError';
  }
}
