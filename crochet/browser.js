// Serves this directory and opens Chrome on the real GPU.
import express from 'express';
import {chromium} from 'playwright';

export const openBrowser = async (addRoutes = () => {}) => {
  const app = express().use(express.static(import.meta.dirname));
  addRoutes(app);
  const server = app.listen(0);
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
