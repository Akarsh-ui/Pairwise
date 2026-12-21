export const EXECUTABLE_LANGUAGES = [
  'python',
  'c',
  'cpp',
  'java',
  'javascript',
  'typescript',
  'go',
  'php',
] as const;

export const SUPPORTED_LANGUAGES = [
  ...EXECUTABLE_LANGUAGES,
  'html',
  'css',
] as const;

// Exact 8 languages shown in the editor selector and supported by Run Code
export const SELECTABLE_LANGUAGES = EXECUTABLE_LANGUAGES;

export type ExecutableLanguage = (typeof EXECUTABLE_LANGUAGES)[number];
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export interface LanguageConfig {
  id: SupportedLanguage;
  label: string;
  shortLabel: string;
  monacoId: string;
  defaultFilename: string;
  extension: string;
  accent: string;
  textOnAccent: string;
  executable: boolean;
  runtimeLabel?: string;
}

export const LANGUAGE_CATALOG: Record<SupportedLanguage, LanguageConfig> = {
  python: {
    id: 'python',
    label: 'Python',
    shortLabel: 'PY',
    monacoId: 'python',
    defaultFilename: 'main.py',
    extension: '.py',
    accent: '#FFD447',
    textOnAccent: '#17181D',
    executable: true,
    runtimeLabel: 'Python 3.13',
  },
  c: {
    id: 'c',
    label: 'C',
    shortLabel: 'C',
    monacoId: 'c',
    defaultFilename: 'main.c',
    extension: '.c',
    accent: '#C7B8FF',
    textOnAccent: '#17181D',
    executable: true,
    runtimeLabel: 'GCC 13.2',
  },
  cpp: {
    id: 'cpp',
    label: 'C++',
    shortLabel: 'C++',
    monacoId: 'cpp',
    defaultFilename: 'main.cpp',
    extension: '.cpp',
    accent: '#3765F5',
    textOnAccent: '#FFFFFF',
    executable: true,
    runtimeLabel: 'GCC 13.2',
  },
  java: {
    id: 'java',
    label: 'Java',
    shortLabel: 'JV',
    monacoId: 'java',
    defaultFilename: 'Main.java',
    extension: '.java',
    accent: '#FF7139',
    textOnAccent: '#17181D',
    executable: true,
    runtimeLabel: 'OpenJDK 21',
  },
  javascript: {
    id: 'javascript',
    label: 'JavaScript',
    shortLabel: 'JS',
    monacoId: 'javascript',
    defaultFilename: 'main.js',
    extension: '.js',
    accent: '#FFD447',
    textOnAccent: '#17181D',
    executable: true,
    runtimeLabel: 'Node.js 20',
  },
  typescript: {
    id: 'typescript',
    label: 'TypeScript',
    shortLabel: 'TS',
    monacoId: 'typescript',
    defaultFilename: 'main.ts',
    extension: '.ts',
    accent: '#3765F5',
    textOnAccent: '#FFFFFF',
    executable: true,
    runtimeLabel: 'TypeScript 5.6',
  },
  go: {
    id: 'go',
    label: 'Go',
    shortLabel: 'GO',
    monacoId: 'go',
    defaultFilename: 'main.go',
    extension: '.go',
    accent: '#B9E84B',
    textOnAccent: '#17181D',
    executable: true,
    runtimeLabel: 'Go Playground',
  },
  php: {
    id: 'php',
    label: 'PHP',
    shortLabel: 'PHP',
    monacoId: 'php',
    defaultFilename: 'main.php',
    extension: '.php',
    accent: '#C7B8FF',
    textOnAccent: '#17181D',
    executable: true,
    runtimeLabel: 'PHP 8.3',
  },
  html: {
    id: 'html',
    label: 'HTML/CSS',
    shortLabel: 'WEB',
    monacoId: 'html',
    defaultFilename: 'index.html',
    extension: '.html',
    accent: '#FF7139',
    textOnAccent: '#17181D',
    executable: false,
  },
  css: {
    id: 'css',
    label: 'CSS',
    shortLabel: 'CSS',
    monacoId: 'css',
    defaultFilename: 'styles.css',
    extension: '.css',
    accent: '#C7B8FF',
    textOnAccent: '#17181D',
    executable: false,
  },
};

export function isExecutableLanguage(raw: string): raw is ExecutableLanguage {
  return (EXECUTABLE_LANGUAGES as readonly string[]).includes(raw);
}

export function normalizeLanguage(raw: unknown): SupportedLanguage {
  if (typeof raw !== 'string') return 'javascript';
  const lower = raw.trim().toLowerCase();
  if ((SUPPORTED_LANGUAGES as readonly string[]).includes(lower)) {
    return lower as SupportedLanguage;
  }
  if (lower === 'c++') return 'cpp';
  if (lower === 'html/css' || lower === 'htm') return 'html';
  if (lower === 'js') return 'javascript';
  if (lower === 'ts') return 'typescript';
  if (lower === 'py') return 'python';
  if (lower === 'golang') return 'go';
  if (lower === 'php8' || lower === 'php7') return 'php';
  return 'javascript';
}

export function inferLanguageFromFilename(filename: string): SupportedLanguage {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (
    lower.endsWith('.cpp') ||
    lower.endsWith('.cc') ||
    lower.endsWith('.cxx') ||
    lower.endsWith('.hpp')
  ) {
    return 'cpp';
  }
  if (lower.endsWith('.c') || lower.endsWith('.h')) return 'c';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'typescript';
  if (lower.endsWith('.go')) return 'go';
  if (lower.endsWith('.php')) return 'php';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  return 'javascript';
}

export function getStarterCode(
  language: SupportedLanguage,
  title: string,
): string {
  switch (language) {
    case 'python':
      return `# ${title}
# Shared live during this session and cleared when the meeting ends.

def solve():
    print("Hello from Pairwise!")


if __name__ == "__main__":
    solve()
`;
    case 'c':
      return `// ${title}
// Shared live during this session and cleared when the meeting ends.

#include <stdio.h>

int main(void) {
    printf("Hello from Pairwise!\\n");
    return 0;
}
`;
    case 'cpp':
      return `// ${title}
// Shared live during this session and cleared when the meeting ends.

#include <iostream>
#include <vector>

int main() {
    std::cout << "Hello from Pairwise!" << std::endl;
    return 0;
}
`;
    case 'java':
      return `// ${title}
// Shared live during this session and cleared when the meeting ends.

public class Main {
    public static void main(String[] args) {
        System.out.println("Hello from Pairwise!");
    }
}
`;
    case 'typescript':
      return `// ${title}
// Shared live during this session and cleared when the meeting ends.

function greet(name: string): string {
  return \`Hello, \${name}!\`;
}

console.log(greet("Pairwise"));
`;
    case 'go':
      return `// ${title}
// Shared live during this session and cleared when the meeting ends.

package main

import "fmt"

func main() {
    fmt.Println("Hello from Pairwise!")
}
`;
    case 'php':
      return `<?php
// ${title}
// Shared live during this session and cleared when the meeting ends.

echo "Hello from Pairwise!\\n";
`;
    case 'html':
      return `<!-- ${title} -->
<!-- Shared live during this session and cleared when the meeting ends. -->
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${title}</title>
  </head>
  <body>
    <h1>Hello from Pairwise</h1>
  </body>
</html>
`;
    case 'css':
      return `/* ${title} */
/* Shared live during this session and cleared when the meeting ends. */

:root {
  --ink: #17181d;
  --accent: #3765f5;
}
`;
    case 'javascript':
    default:
      return `// ${title}
// Shared live during this session and cleared when the meeting ends.

function solve() {
  console.log("Hello from Pairwise!");
}

solve();
`;
  }
}
