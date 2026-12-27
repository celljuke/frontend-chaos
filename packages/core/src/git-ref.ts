// A branch, a tag, a commit or an expression such as HEAD^ or HEAD~2. It never
// starts with a dash, so Git cannot read it as an option.
export const gitRef = /^[\w@][\w./@{}^~+#-]*$/;
