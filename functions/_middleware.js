// The apex domain redirects to www, as it did on Vercel. Pages serves every
// custom domain from the same deployment, so the redirect lives here.
export const onRequest = async (context) => {
  const url = new URL(context.request.url);
  if (url.hostname === "warrenwill.net") {
    url.hostname = "www.warrenwill.net";
    return Response.redirect(url.toString(), 308);
  }
  return context.next();
};
