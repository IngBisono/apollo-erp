import { configure } from "@testing-library/react";

// Pages load on demand: the first one of a file is compiled while the test waits, which can take over a second.
configure({ asyncUtilTimeout: 4000 });
