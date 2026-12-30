package planner

func (p *Planner) contactAt(c Command) (*Contact, error) {
	x := p.State.Contacts[c.PersonID]
	if x == nil {
		return nil, refuse(CodeNotFound, "That contact no longer exists.")
	}
	return x, checkRev(c.Rev, x.Rev)
}

func (p *Planner) saveContact(c Command) (string, error) {
	x := &Contact{ID: p.newID()}
	if c.PersonID != "" {
		var err error
		if x, err = p.contactAt(c); err != nil {
			return "", err
		}
	}
	// The reminder switch of a saved contact leaves the name out.
	if c.PersonID == "" || c.Name != nil {
		name, err := cleanText(c.Name, "A name")
		if err != nil {
			return "", err
		}
		x.Name = name
	}
	if c.Flagged != nil && *c.Flagged != x.Flagged {
		x.Flagged = *c.Flagged
		p.record(x.ID, "flagged", Owner, Event{SubjectType: "contact", Data: map[string]any{"flagged": x.Flagged}})
	}
	p.State.Contacts[x.ID] = x
	return x.ID, nil
}

func (p *Planner) deleteContact(c Command) (string, error) {
	x, err := p.contactAt(c)
	if err != nil {
		return "", err
	}
	delete(p.State.Contacts, x.ID)
	p.Erased = append(p.Erased, x.ID)
	return "", nil
}

func (p *Planner) contactContacted(c Command) (string, error) {
	x, err := p.contactAt(c)
	if err != nil {
		return "", err
	}
	action := "contacted"
	switch {
	case c.Undo && x.LastContacted != p.today:
		return "", refuse(CodeInvalid, "Only today's contact can be undone.")
	case c.Undo:
		x.Flagged, x.LastContacted, x.ContactedBefore = x.FlaggedBefore, x.ContactedBefore, ""
		action = "contact_undone"
	default:
		if x.LastContacted != p.today {
			x.ContactedBefore, x.FlaggedBefore = x.LastContacted, false
		}
		// A second contact on one day can answer a reminder set after the first.
		x.FlaggedBefore = x.FlaggedBefore || x.Flagged
		x.Flagged, x.LastContacted = false, p.today
	}
	p.record(x.ID, action, Owner, Event{SubjectType: "contact"})
	return x.ID, nil
}
