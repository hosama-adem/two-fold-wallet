package loadseed

import (
	"regexp"
	"testing"
)

func TestPhoneBlockIsReservedAndUnique(t *testing.T) {
	re := regexp.MustCompile(`^\+251[79][0-9]{8}$`)
	seenPhone := map[string]struct{}{}
	seenHandle := map[string]struct{}{}

	first, err := Phone(0)
	if err != nil || first != "+251910000000" {
		t.Fatalf("Phone(0) = %q, %v", first, err)
	}
	last, err := Phone(MaxWallets - 1)
	if err != nil || last != "+251910000999" {
		t.Fatalf("Phone(last) = %q, %v", last, err)
	}
	if _, err := Phone(-1); err == nil {
		t.Fatal("expected Phone(-1) to fail")
	}
	if _, err := Phone(MaxWallets); err == nil {
		t.Fatal("expected Phone(MaxWallets) to fail")
	}

	for i := 0; i < MaxWallets; i++ {
		phone, err := Phone(i)
		if err != nil {
			t.Fatal(err)
		}
		if !re.MatchString(phone) {
			t.Fatalf("phone %q fails users_phone_e164_format", phone)
		}
		if _, ok := seenPhone[phone]; ok {
			t.Fatalf("duplicate phone %s", phone)
		}
		seenPhone[phone] = struct{}{}

		handle, err := Handle(i)
		if err != nil {
			t.Fatal(err)
		}
		if _, ok := seenHandle[handle]; ok {
			t.Fatalf("duplicate handle %s", handle)
		}
		seenHandle[handle] = struct{}{}
	}

	if first == "+251911000042" || last == "+251911000042" {
		t.Fatal("load block collided with the dev wallet")
	}
}
