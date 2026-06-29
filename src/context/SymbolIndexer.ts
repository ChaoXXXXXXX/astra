export type SymbolKind = 'class' | 'function' | 'interface' | 'const' | 'method';

export interface SymbolRecord {
  kind: SymbolKind;
  name: string;
  file: string;
  line: number;
  signature: string;
}

const methodKeywords = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return']);

export class SymbolIndexer {
  indexFile(file: string, content: string): SymbolRecord[] {
    const symbols: SymbolRecord[] = [];
    let classDepth = 0;

    content.split('\n').forEach((rawLine, index) => {
      const line = rawLine.trim();
      const lineNumber = index + 1;
      const declaration = line.match(/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(class|interface)\s+([A-Za-z_$][\w$]*)/);
      const functionDeclaration = line.match(
        /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/,
      );
      const constDeclaration = line.match(/^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?:[:=]|$)/);
      const methodDeclaration = line.match(/^(?:public\s+|private\s+|protected\s+|static\s+|async\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*[:\w\s<>[\],|&?.]*\{/);

      if (declaration) {
        symbols.push({
          kind: declaration[1] as SymbolKind,
          name: declaration[2],
          file,
          line: lineNumber,
          signature: line,
        });
      } else if (functionDeclaration) {
        symbols.push({
          kind: 'function',
          name: functionDeclaration[1],
          file,
          line: lineNumber,
          signature: line,
        });
      } else if (constDeclaration) {
        symbols.push({
          kind: 'const',
          name: constDeclaration[1],
          file,
          line: lineNumber,
          signature: line,
        });
      } else if (classDepth > 0 && methodDeclaration && !methodKeywords.has(methodDeclaration[1])) {
        symbols.push({
          kind: 'method',
          name: methodDeclaration[1],
          file,
          line: lineNumber,
          signature: line,
        });
      }

      classDepth += countChar(rawLine, '{') - countChar(rawLine, '}');
      if (classDepth < 0) classDepth = 0;
    });

    return symbols;
  }

  extract(content: string): string[] {
    return this.indexFile('(inline)', content).map((symbol) => symbol.name);
  }
}

function countChar(value: string, char: string): number {
  return [...value].filter((item) => item === char).length;
}
