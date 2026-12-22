// The second half of gate.test.js under npm test (see part.js): it runs the tests that file leaves to part 2.
process.env.SC_PART = '2';
await import('./gate.test.js');
