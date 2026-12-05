# Bandcamp Spotify-Like Wrapper Analysis

**Date**: February 24, 2026  
**Objective**: Build a wrapper for Bandcamp that enables autoplay functionality like Spotify (e.g., run playlists automatically based on initial song selection)

---

## Build Routes

### Route 1: **Browser Extension** (Lowest barrier)
- Inject into Bandcamp's web player
- Intercept player state, enhance with queuing logic
- Autoplay by detecting song end → triggering next track
- **Workload**: Medium | **Success chance**: 80%+
- **Pros**: Works immediately on existing Bandcamp site, no API dependency
- **Cons**: Limited to browser, fragile if Bandcamp changes DOM

### Route 2: **Scraping + Web Wrapper** (Moderate)
- Scrape Bandcamp playlists/collections via Cheerio/Puppeteer
- Build standalone web player with playlist queue
- Use embedded audio or redirect to Bandcamp streams
- **Workload**: Medium-High | **Success chance**: 70%
- **Pros**: Full control over UI/UX, mobile-friendly possible
- **Cons**: Fragile scraping, terms of service issues, requires hosting

### Route 3: **Mobile Companion App** (Leverages your workspace)
- React Native or iOS native (existing Swift infrastructure available)
- Link to user's Bandcamp account via OAuth (if available) or manual collection input
- Local playlist database, autoplay logic
- **Workload**: High | **Success chance**: 60%
- **Pros**: Native feel, push notifications, offline support
- **Cons**: Requires API integration Bandcamp may not support, iOS App Store review risk

### Route 4: **Desktop App + Electron** (Mid-range friction)
- Electron wrapper around Bandcamp with enhanced queue management
- Similar to Route 1 but standalone
- **Workload**: Medium | **Success chance**: 75%
- **Pros**: Cross-platform, not dependent on browser
- **Cons**: Electron overhead, still needs scraping for playlist data

### Route 5: **API Reverse Engineering** (High risk/reward)
- Analyze Bandcamp's undocumented API calls
- Build direct integration
- **Workload**: High-Very High | **Success chance**: 40%
- **Pros**: Most reliable long-term if successful
- **Cons**: Fragile, legal gray area, likely breaks when Bandcamp updates

---

## Key Technical Blockers

| Challenge | Severity | Solution |
|-----------|----------|----------|
| **Bandcamp API Access** | 🔴 Critical | Limited public API; may need scraping or unofficial endpoints |
| **Audio Streaming Rights** | 🟠 High | Can't proxy streams legally; must redirect to Bandcamp |
| **Dynamic Playlist Generation** | 🟡 Medium | Requires collecting play data or using similar artists |
| **User Authentication** | 🟡 Medium | Bandcamp OAuth unclear; might use email/password (risky) |
| **Playlist Persistence** | 🟢 Low | Store locally or in own database |

---

## Recommendation

**For Fast Validation: Route 1 (Browser Extension)**
- Fastest proof-of-concept (1-2 weeks)
- Highest success rate
- Minimal legal exposure
- Can expand to Route 3 (mobile app) once validated

**For a Long-Term Product: Route 3 (Mobile Companion App)**
- Better UX/distribution potential
- Works alongside Bandcamp browser
- Existing mobile infrastructure available in workspace
- More effort (3-4 weeks) but more defensible

---

## Questions to Refine

- [ ] Personal use or product for distribution?
- [ ] Mobile priority or desktop OK?
- [ ] Should playlists auto-generate or just play sequentially?
- [ ] Need offline support?
