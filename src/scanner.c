#include "tree_sitter/parser.h"

#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

/*
 * Weyl is line-sensitive only where a statement ends.  This scanner owns that
 * decision, together with the single-line `model` title, the contextual head
 * words of the high-level constructions, and the `given … with …` clause.
 *
 * A newline ends a statement exactly when it is followed (skipping horizontal
 * whitespace) by
 *   - another newline (a blank line), or
 *   - one of the twelve statement-leading keywords in the first column, or
 *   - a comment in the first column, or
 *   - a bare definition `name ≔` (or `name :=`) in the first column, or
 *   - end of file.
 *
 * Inside an indented `theorem` body a keyword therefore does not end the
 * enclosing statement; a dedented keyword or a blank line does, as
 * `THEOREM_END`.  The rules depend only on the text ahead and the parser's
 * valid symbols, so the scanner keeps no state.
 *
 * The construction heads (`stack`, `couple`, `gauge`, `condense`, `boundary`,
 * `dual`, `integrate`, `paramagnet`) are contextual, exactly as in the
 * reference parser's `combinator_head`: the word is a keyword only when the
 * following tokens make the construction well-formed, and an ordinary
 * identifier otherwise (`define y ≔ gauge + dual`).  `with` similarly starts a
 * `given` clause only when the rest of its line contains a `↔` mapping.
 */

enum TokenType {
  STATEMENT_SEPARATOR,
  THEOREM_END,
  MODEL_TITLE,
  STACK_KEYWORD,
  COUPLE_KEYWORD,
  GAUGE_KEYWORD,
  CONDENSE_KEYWORD,
  BOUNDARY_KEYWORD,
  DUAL_KEYWORD,
  INTEGRATE_KEYWORD,
  PARAMAGNET_KEYWORD,
  WITH_KEYWORD,
  SECTOR_KEYWORD,
  THEOREM_HEAD,
  BARE_DEFINE_HEAD,
  TOKEN_COUNT,
};

static const char *const STATEMENT_KEYWORDS[] = {
  "model", "units", "given", "define", "claim", "check",
  "require", "expand", "solve", "estimate", "compare", "theorem",
};

static bool is_space(int32_t c) {
  return c == ' ' || c == '\t' || c == '\f';
}

static bool is_newline(int32_t c) {
  return c == '\n' || c == '\r';
}

static bool is_ascii_alpha(int32_t c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}

static bool is_ascii_digit(int32_t c) {
  return c >= '0' && c <= '9';
}

/* Characters accepted by the grammar's identifier rule after its first byte. */
static bool is_identifier_continue(int32_t c) {
  if (c >= 0x80) return true;
  return is_ascii_alpha(c) || is_ascii_digit(c) || c == '_' || c == '\'';
}

/* Can `c` begin an identifier-like atom or a delimited group?  Mirrors the
 * reference parser's `starts_operand`. */
static bool starts_operand(int32_t c) {
  if (c == '(' || c == '{') return true;
  if (is_ascii_digit(c)) return true;
  if (c >= 0x80) return true;
  return is_ascii_alpha(c);
}

static void consume_newline(TSLexer *lexer) {
  if (lexer->lookahead == '\r') {
    lexer->advance(lexer, true);
    if (lexer->lookahead == '\n') lexer->advance(lexer, true);
  } else {
    lexer->advance(lexer, true);
  }
}

/* Read an ASCII word into `buf`; leaves the lexer just past the word.
 * Returns the full length, which may exceed `capacity - 1`. */
static int read_word(TSLexer *lexer, char *buf, int capacity) {
  int len = 0;
  while (is_ascii_alpha(lexer->lookahead)) {
    if (len + 1 < capacity) buf[len] = (char)lexer->lookahead;
    len++;
    lexer->advance(lexer, false);
  }
  int stored = len + 1 < capacity ? len : capacity - 1;
  buf[stored] = '\0';
  return len;
}

static bool word_equals(const char *buf, int len, const char *word) {
  size_t expected = strlen(word);
  return (size_t)len == expected && memcmp(buf, word, expected) == 0;
}

/* Skip whitespace, newlines and `--` comments.  Used only after `mark_end`, so
 * the skipped text is not part of the emitted token. */
static void skip_trivia(TSLexer *lexer) {
  for (;;) {
    int32_t c = lexer->lookahead;
    if (is_space(c) || is_newline(c)) {
      lexer->advance(lexer, false);
      continue;
    }
    if (c == '-') {
      lexer->advance(lexer, false);
      if (lexer->lookahead == '-') {
        while (lexer->lookahead != 0 && !is_newline(lexer->lookahead)) {
          lexer->advance(lexer, false);
        }
        continue;
      }
      return;
    }
    return;
  }
}

static bool scan_model_title(TSLexer *lexer) {
  while (is_space(lexer->lookahead)) lexer->advance(lexer, true);
  if (lexer->lookahead == 0 || is_newline(lexer->lookahead)) return false;

  // A line that is only a comment has no title; `model` is complete on its own.
  if (lexer->lookahead == '-') {
    lexer->advance(lexer, false);
    if (lexer->lookahead == '-') return false;
  }

  while (lexer->lookahead != 0 && !is_newline(lexer->lookahead)) {
    if (lexer->lookahead == '-') {
      /* A trailing `-- comment` belongs to the line, not to the title. */
      lexer->mark_end(lexer);
      lexer->advance(lexer, false);
      if (lexer->lookahead == '-') {
        lexer->result_symbol = MODEL_TITLE;
        return true;
      }
      continue;
    }
    lexer->advance(lexer, false);
  }

  lexer->mark_end(lexer);
  lexer->result_symbol = MODEL_TITLE;
  return true;
}

static bool is_statement_keyword(const char *word) {
  for (size_t i = 0; i < sizeof(STATEMENT_KEYWORDS) / sizeof(STATEMENT_KEYWORDS[0]); i++) {
    if (strcmp(word, STATEMENT_KEYWORDS[i]) == 0) return true;
  }
  return false;
}

/* What `skip_leading_trivia` crossed before the next token. */
typedef struct {
  int newlines;    /* line breaks crossed */
  bool blank;      /* one of the crossed lines was empty */
  bool comment;    /* stopped in front of a `--` comment */
  int32_t column;  /* column of the stop */
} Trivia;

/* Skip spaces, newlines and comments as token-excluded trivia.  Used before
 * reading a contextual word so that a clause or construction on a continuation
 * line is still recognised.  With `stop_at_comment` a comment is left to the
 * internal lexer (so it stays in the tree): the scanner stops with only its
 * first `-` consumed, as a non-skipped character after the last `mark_end`.
 * `mark_end` is set at every line start, so a statement break the caller emits
 * is a zero-width token there. */
static Trivia skip_leading_trivia(TSLexer *lexer, bool stop_at_comment) {
  Trivia t = {0, false, false, 0};
  bool line_empty = false;
  for (;;) {
    int32_t c = lexer->lookahead;
    t.column = (int32_t)lexer->get_column(lexer);
    if (is_space(c)) {
      lexer->advance(lexer, true);
      continue;
    }
    if (is_newline(c)) {
      if (t.newlines > 0 && line_empty) t.blank = true;
      t.newlines++;
      line_empty = true;
      consume_newline(lexer);
      lexer->mark_end(lexer);
      continue;
    }
    if (c == '-') {
      lexer->advance(lexer, !stop_at_comment);
      if (lexer->lookahead != '-') return t;
      if (stop_at_comment) {
        t.comment = true;
        return t;
      }
      line_empty = false;
      while (lexer->lookahead != 0 && !is_newline(lexer->lookahead)) {
        lexer->advance(lexer, true);
      }
      continue;
    }
    return t;
  }
}

/* Emit a statement break whose zero-width extent the caller marked at the
 * start of the line.  Inside a theorem every break closes it: an indented body
 * never breaks, so a break there is a blank line, end of input or a dedented
 * statement start. */
static bool emit_break(TSLexer *lexer, const bool *valid_symbols) {
  if (valid_symbols[THEOREM_END]) {
    lexer->result_symbol = THEOREM_END;
    return true;
  }
  if (!valid_symbols[STATEMENT_SEPARATOR]) return false;
  lexer->result_symbol = STATEMENT_SEPARATOR;
  return true;
}

static bool is_contextual_word(const char *word, int len) {
  static const char *const WORDS[] = {
    "with", "in", "stack", "couple", "gauge", "condense",
    "boundary", "dual", "integrate", "paramagnet",
  };
  for (size_t i = 0; i < sizeof(WORDS) / sizeof(WORDS[0]); i++) {
    if (word_equals(word, len, WORDS[i])) return true;
  }
  return false;
}

/* A theorem name: an identifier-like run immediately followed (after spaces)
 * by `:`.  Emitting this as a token keeps the name header out of the
 * expression-atom ambiguity. */
static bool scan_theorem_head(TSLexer *lexer) {
  while (is_space(lexer->lookahead)) lexer->advance(lexer, true);
  int32_t c = lexer->lookahead;
  if (!(is_ascii_alpha(c) || c >= 0x80)) return false;

  for (;;) {
    c = lexer->lookahead;
    if (is_ascii_alpha(c) || is_ascii_digit(c) || c == '_' || c == '\'' ||
        c >= 0x80) {
      lexer->advance(lexer, false);
    } else {
      break;
    }
  }
  lexer->mark_end(lexer);
  while (is_space(lexer->lookahead)) lexer->advance(lexer, false);
  if (lexer->lookahead != ':') return false;
  lexer->advance(lexer, false);
  if (lexer->lookahead == '=') return false; /* `x := …` is a definition */
  lexer->result_symbol = THEOREM_HEAD;
  return true;
}

/* Does the rest of the line contain a `↔` mapping?  The lexer is already past
 * the `with` word; only the emitted token is marked by the caller. */
static bool line_has_bi_arrow(TSLexer *lexer) {
  static const char BI_ARROW_COMMAND[] = "leftrightarrow";

  while (lexer->lookahead != 0 && !is_newline(lexer->lookahead)) {
    int32_t c = lexer->lookahead;
    if (c == 0x2194) return true;  /* ↔ */
    if (c == '-') {
      lexer->advance(lexer, false);
      if (lexer->lookahead == '-') return false;  /* trailing comment */
      continue;
    }
    if (c == '<') {
      lexer->advance(lexer, false);
      if (lexer->lookahead == '-') {
        lexer->advance(lexer, false);
        if (lexer->lookahead == '>') return true;  /* <-> */
      }
      continue;
    }
    if (c == '\\') {
      size_t k = 0;
      lexer->advance(lexer, false);
      while (BI_ARROW_COMMAND[k] != '\0' && lexer->lookahead == BI_ARROW_COMMAND[k]) {
        k++;
        lexer->advance(lexer, false);
      }
      if (BI_ARROW_COMMAND[k] == '\0') return true;  /* \leftrightarrow */
      continue;
    }
    lexer->advance(lexer, false);
  }
  return false;
}

/*
 * The line-sensitive scanner.  Every newline the external scanner sees passes
 * through here, so the statement-break rules of the header comment are decided
 * in one place, together with the bare-definition head and the contextual
 * words (construction heads, `with`, `in the sector`), each emitted only when
 * its follower makes the phrase well-formed.
 */
static bool scan_line(TSLexer *lexer, const bool *valid_symbols) {
  bool breaks = valid_symbols[STATEMENT_SEPARATOR] || valid_symbols[THEOREM_END];
  Trivia trivia = skip_leading_trivia(lexer, breaks);
  int newlines = trivia.newlines;
  /* The first column of a fresh line, where a statement may end. */
  bool at_break = breaks && newlines > 0 && trivia.column == 0;
  if (breaks && newlines > 0 &&
      (lexer->lookahead == 0 || trivia.blank || (trivia.comment && trivia.column == 0))) {
    return emit_break(lexer, valid_symbols);
  }
  if (trivia.comment) return false;
  if (!(is_ascii_alpha(lexer->lookahead) || lexer->lookahead >= 0x80)) return false;
  if (lexer->lookahead == 0x2254) return false; /* `≔` with no name before it */

  char word[16];
  int len = 0;
  while (is_identifier_continue(lexer->lookahead) && lexer->lookahead != 0x2254) {
    if (len + 1 < (int)sizeof(word))
      word[len] = lexer->lookahead < 0x80 ? (char)lexer->lookahead : '?';
    len++;
    lexer->advance(lexer, false);
  }
  word[len < (int)sizeof(word) ? len : (int)sizeof(word) - 1] = 0;
  bool fits = len > 0 && (size_t)len < sizeof(word);
  if (at_break && fits && is_statement_keyword(word)) {
    return emit_break(lexer, valid_symbols);
  }

  /* A head token ends with its word; at a break the end stays at the line
   * start until the line is known not to open a bare definition. */
  bool contextual = fits && is_contextual_word(word, len);
  if (!at_break || contextual) lexer->mark_end(lexer);
  while (is_space(lexer->lookahead)) lexer->advance(lexer, false);
  bool defines = lexer->lookahead == 0x2254;
  if (lexer->lookahead == ':') {
    lexer->advance(lexer, false);
    if (lexer->lookahead != '=') return false;
    defines = true;
  }
  if (defines) {
    /* `name ≔` opens a statement in the first column and only there: an
     * indented `y ≔ 2` continues the line above. */
    if (trivia.column != 0) return false;
    if (at_break && !contextual) return emit_break(lexer, valid_symbols);
    /* `gauge ≔ …` right after a theorem body: the end is already past the
     * line start, so the break cannot be emitted; leave it to recovery. */
    if (at_break && valid_symbols[THEOREM_END]) return false;
    if (!valid_symbols[BARE_DEFINE_HEAD]) return false;
    lexer->result_symbol = BARE_DEFINE_HEAD;
    return true;
  }
  if (!contextual) return false;

  if (word_equals(word, len, "with")) {
    if (!valid_symbols[WITH_KEYWORD]) return false;
    /* On a fresh line `with` opens the clause, exactly as in the reference
     * parser; on the same line it does so only for a `↔` mapping. */
    if (newlines == 0 && !line_has_bi_arrow(lexer)) return false;
    lexer->result_symbol = WITH_KEYWORD;
    return true;
  }

  if (word_equals(word, len, "in")) {
    if (!valid_symbols[SECTOR_KEYWORD]) return false;
    skip_trivia(lexer);
    if (!is_ascii_alpha(lexer->lookahead)) return false;
    char next[16];
    int next_len = read_word(lexer, next, sizeof(next));
    if (next_len == 0 || (size_t)next_len >= sizeof(next)) return false;
    if (is_identifier_continue(lexer->lookahead)) return false;
    if (!word_equals(next, next_len, "the") &&
        !word_equals(next, next_len, "sector")) {
      return false;
    }
    lexer->result_symbol = SECTOR_KEYWORD;
    return true;
  }

  /* A head after a blank line cannot continue the previous statement. */
  if (trivia.blank) return false;

  enum TokenType type;
  if (word_equals(word, len, "stack")) type = STACK_KEYWORD;
  else if (word_equals(word, len, "couple")) type = COUPLE_KEYWORD;
  else if (word_equals(word, len, "gauge")) type = GAUGE_KEYWORD;
  else if (word_equals(word, len, "condense")) type = CONDENSE_KEYWORD;
  else if (word_equals(word, len, "boundary")) type = BOUNDARY_KEYWORD;
  else if (word_equals(word, len, "dual")) type = DUAL_KEYWORD;
  else if (word_equals(word, len, "integrate")) type = INTEGRATE_KEYWORD;
  else if (word_equals(word, len, "paramagnet")) type = PARAMAGNET_KEYWORD;
  else return false;

  if (!valid_symbols[type]) return false;


  skip_trivia(lexer);

  bool ok;
  switch (type) {
    case STACK_KEYWORD:
      ok = lexer->lookahead == '(';
      break;
    case GAUGE_KEYWORD:
    case CONDENSE_KEYWORD:
      /* The reference parser's `combinator_head` needs only an operand; the
       * `in` separator is optional there too. */
      ok = starts_operand(lexer->lookahead);
      break;
    case BOUNDARY_KEYWORD:
    case DUAL_KEYWORD:
    case INTEGRATE_KEYWORD:
    case PARAMAGNET_KEYWORD: {
      const char *follows =
        type == BOUNDARY_KEYWORD ? "terms" :
        type == DUAL_KEYWORD ? "of" :
        type == INTEGRATE_KEYWORD ? "out" : "on";
      char next[16];
      if (!is_ascii_alpha(lexer->lookahead)) {
        ok = false;
      } else {
        int next_len = read_word(lexer, next, sizeof(next));
        ok = next_len > 0 && (size_t)next_len < sizeof(next) &&
             !is_identifier_continue(lexer->lookahead) &&
             word_equals(next, next_len, follows);
      }
      break;
    }
    default:
      ok = starts_operand(lexer->lookahead);
      break;
  }

  if (!ok) return false;
  lexer->result_symbol = type;
  return true;
}

/* The scanner is stateless: every decision is made from the text ahead and
 * the parser's valid symbols, so there is nothing to serialise. */
void *tree_sitter_weyl_external_scanner_create(void) { return NULL; }

void tree_sitter_weyl_external_scanner_destroy(void *payload) { (void)payload; }

unsigned tree_sitter_weyl_external_scanner_serialize(void *payload, char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}

void tree_sitter_weyl_external_scanner_deserialize(void *payload, const char *buffer,
                                                  unsigned length) {
  (void)payload;
  (void)buffer;
  (void)length;
}

bool tree_sitter_weyl_external_scanner_scan(void *payload, TSLexer *lexer,
                                            const bool *valid_symbols) {
  (void)payload;

  /* Every token valid means the parser is recovering from an error; a
   * speculative title or head would swallow the line. */
  bool all_valid = true;
  for (int i = 0; i < TOKEN_COUNT; i++) {
    if (!valid_symbols[i]) {
      all_valid = false;
      break;
    }
  }
  if (all_valid) return false;

  while (is_space(lexer->lookahead)) lexer->advance(lexer, true);

  /*
   * A scanner that consumes a word and then declines must not be followed by
   * another scanner: the lexer is only rewound after this whole call returns.
   * A theorem name never follows a line break, so a newline always goes to
   * `scan_line`, which decides whether the statement (or theorem) ends.
   */
  if (valid_symbols[THEOREM_HEAD] && !is_newline(lexer->lookahead)) {
    return scan_theorem_head(lexer);
  }

  if (valid_symbols[MODEL_TITLE]) {
    if (scan_model_title(lexer)) return true;
    return is_newline(lexer->lookahead) && scan_line(lexer, valid_symbols);
  }

  return scan_line(lexer, valid_symbols);
}
