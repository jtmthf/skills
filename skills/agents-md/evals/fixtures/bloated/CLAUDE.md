# CLAUDE.md

This file gives you instructions for working in this repository. Please read it carefully and follow all of the rules below at all times. This is very important.

## About this project

This is a web application. It is built with modern web technologies and follows industry best practices. The goal of the project is to provide a great experience for our users. We care a lot about quality. Always write clean, maintainable, well-structured code that other developers can understand. Be careful and thoughtful in everything you do.

## Code Style

- Use 2 spaces for indentation, never tabs.
- Always use semicolons at the end of statements.
- Use single quotes for strings, not double quotes.
- Maximum line length is 100 characters.
- Always add trailing commas in multi-line arrays and objects.
- Use camelCase for variables and functions.
- Use PascalCase for components and classes.
- Use UPPER_SNAKE_CASE for constants.
- Prefer const over let. Never use var.
- Always use arrow functions instead of function declarations.
- No console.log statements in committed code.
- Remove all unused imports before committing.
- Sort imports alphabetically.
- Add a space after keywords like if, for, and while.
- Put a space before and after binary operators.

## General principles

- Write clean code.
- Follow the DRY principle (Don't Repeat Yourself).
- Follow the SOLID principles.
- Keep functions small and focused.
- Name things well.
- Write tests for your code.
- Handle errors gracefully.
- Don't over-engineer solutions.
- Think before you code.

## How the code is organized

The code lives in the src folder. Inside src there is a components folder which has all of our React components. There is also a utils folder for utility functions and a hooks folder for custom React hooks. The main entry point is src/main.tsx which renders the App component from src/App.tsx. Routing is handled in src/Router.tsx. The old routing code used to be in src/routes/index.tsx but we moved it.

Here is an example of how to write a component:

```tsx
import React from 'react';

export const Button = ({ label, onClick }: { label: string; onClick: () => void }) => {
  return (
    <button className="btn" onClick={onClick}>
      {label}
    </button>
  );
};
```

Here is how to write a custom hook:

```tsx
import { useState, useEffect } from 'react';

export function useToggle(initial: boolean) {
  const [value, setValue] = useState(initial);
  const toggle = () => setValue((v) => !v);
  return [value, toggle] as const;
}
```

## Data fetching

We fetch data from our API. The API client is in src/lib/api.ts. Always use the API client to make requests. Don't use fetch directly. When you fetch data, make sure to handle loading and error states. Show a spinner while loading. Show an error message if the request fails.

IMPORTANT: All timestamps coming back from the API are in UTC, but the legacy `/v1/orders` endpoint returns them in US Pacific time with no timezone suffix. You must convert these manually with `toUtc()` from src/lib/time.ts before storing them, or the dashboard totals will be off by the offset. This has bitten us multiple times.

## Testing

We use Vitest for testing. Write tests for your components and functions. Put test files next to the file they test with a .test.ts or .test.tsx extension. Run the tests with npm test. Make sure all tests pass before committing. Aim for high test coverage. Test the happy path and the edge cases.

## Git

- Write clear commit messages.
- Use conventional commits format.
- Don't commit directly to main.
- Open a pull request for all changes.
- Keep pull requests small.
- Make sure CI passes.

## Final notes

Thank you for working on this project. Remember to always do your best work. Quality matters. If you have any questions, ask. Good luck!
