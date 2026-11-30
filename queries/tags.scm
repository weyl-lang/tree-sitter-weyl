(define_statement
  name: (define_lhs
    name: (postfix_atom
      base: (identifier) @name))) @definition.function

(expand_statement
  name: (postfix_atom
    base: (identifier) @name)) @definition.function

(given_statement
  names: (postfix_atom
    base: (identifier) @name)) @definition.variable

(for_clause
  (binder
    name: (postfix_atom
      base: (identifier) @name))) @definition.variable

(identifier) @reference
