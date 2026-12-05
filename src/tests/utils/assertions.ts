function isNullish(value: unknown): value is null | undefined {
  return value === null || value === undefined
}

export function requireDefined<Value>(value: Value | null | undefined, description: string): Value {
  if (isNullish(value)) {
    throw new Error(`Expected ${description} to be defined`)
  }
  return value
}

export function requireElement(element: Element | null | undefined, description: string): Element {
  if (!(element instanceof Element)) {
    throw new Error(`Expected ${description} to be an Element`)
  }
  return element
}

export function requireHtmlElement(
  element: Element | null | undefined,
  description: string,
): HTMLElement {
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Expected ${description} to be an HTMLElement`)
  }
  return element
}

export function requireInputElement(
  element: Element | null | undefined,
  description: string,
): HTMLInputElement {
  if (!(element instanceof HTMLInputElement)) {
    throw new Error(`Expected ${description} to be an HTMLInputElement`)
  }
  return element
}
