// Older public-sessions-v1 snapshots have no daily or overnight directory. Continue to fail
// on unexpected hosts, query strings, credentials and non-GET requests.
export function dailyRequest(route){
  const request=route.request(),headers=request.headers()
  return request.method()==='GET'&&!request.postData()&&!headers.authorization&&!headers.cookie&&!headers.referer&&
    /^https:\/\/raw\.githubusercontent\.com\/DISKETR\/tidal-macro\/public-sessions-v1\/(?:daily|night)\.json\?v=\d+$/.test(request.url())
}
