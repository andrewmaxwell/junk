// Serves this directory and opens Chrome on the real GPU.
import express from 'express';
import {chromium} from 'playwright';

export const openBrowser = async () => {
  const server = express()
    .use(express.static(import.meta.dirname))
    .listen(0);
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--use-angle=metal', '--enable-gpu'],
  });
  return {
    browser,
    url: `http://localhost:${server.address().port}`,
    close: async () => {
      await browser.close();
      server.close();
    },
  };
};
