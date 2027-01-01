import '@testing-library/jest-dom';
import { configure } from '@testing-library/react';

// Pages are lazy-loaded, and the first load of a page can take over a second on a busy machine
configure({ asyncUtilTimeout: 5000 });

// jsdom cannot scroll.
window.scrollTo = () => undefined;
