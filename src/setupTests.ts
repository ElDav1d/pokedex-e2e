import '@testing-library/jest-dom'

globalThis.fetch = (input: Parameters<typeof fetch>[0]): Promise<Response> => {
	const url = input instanceof Request ? input.url : String(input)
	throw new Error(`unexpected network request in a test: ${url}`)
}
