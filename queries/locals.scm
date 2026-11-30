(define_statement
  name: (define_lhs
    name: (postfix_atom
      base: (identifier) @local.definition)))

(expand_statement
  name: (postfix_atom
    base: (identifier) @local.definition))

(given_statement
  names: (postfix_atom
    base: (identifier) @local.definition))

(for_clause
  (binder
    name: (postfix_atom
      base: (identifier) @local.definition)))

(identifier) @local.reference
