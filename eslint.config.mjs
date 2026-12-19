import tseslint from 'typescript-eslint'
export default tseslint.config(
 {ignores:['node_modules/**','out/**','release/**','build/**']},
 ...tseslint.configs.recommended,
 {rules:{'no-empty':['error',{allowEmptyCatch:true}]}}
)
