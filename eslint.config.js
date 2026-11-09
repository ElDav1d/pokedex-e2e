import prettier from 'eslint-config-prettier'
import js from '@eslint/js'
import { includeIgnoreFile } from '@eslint/compat'
import globals from 'globals'
import { fileURLToPath } from 'node:url'
import ts from 'typescript-eslint'

const gitignorePath = fileURLToPath(new URL('./.gitignore', import.meta.url))

export default ts.config(
	includeIgnoreFile(gitignorePath),
	// Agent tooling, not product code
	{ ignores: ['.claude/**'] },
	// Inline config comments (eslint-disable…) have no effect and are reported, so the ratchet counts them
	{ linterOptions: { noInlineConfig: true } },
	js.configs.recommended,
	...ts.configs.recommended,
	prettier,
	{
		files: ['**/*.{js,mjs,jsx,ts,tsx}'],
		languageOptions: {
			ecmaVersion: 2022,
			sourceType: 'module',
			parserOptions: {
				ecmaFeatures: {
					jsx: true
				}
			},
			globals: {
				...globals.browser,
				...globals.node
			}
		},
		rules: {
			// Prevent describe blocks in tests - use file naming for context
			'no-restricted-syntax': [
				'error',
				{
					selector: "CallExpression[callee.name='describe']",
					message: 'Use file naming for test context instead of describe blocks. Tests should be flat with descriptive names.'
				}
			]
		}
	}
)
