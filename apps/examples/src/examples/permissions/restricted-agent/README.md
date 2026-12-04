---
title: Restricted agent
component: ./RestrictedAgentExample.tsx
priority: 8
keywords: [permissions, onBeforeCommit, sync, agent, ai, owner, restrict]
---

Let an agent act for a user, with no more rights than the user and some limits of its own.

---

Alice and Bob each own the shapes that they make, as in the shape ownership example. The middle column is an agent that acts for Alice. It connects with its own id, and the room checks it with Alice's rules, then with the agent's own limit: it can add rectangles only.

Use the agent's buttons:

- **Add rectangle**: allowed. The new shape belongs to Alice.
- **Add ellipse**: the room rejects it, because the agent can add rectangles only.
- **Move Alice's**: allowed, because Alice can move them.
- **Move Bob's**: the room rejects it, because Alice cannot move them.

The agent's editor has no checks of its own. It tries, and the room's reason comes back as a toast, which an agent can read and use to try another way.
