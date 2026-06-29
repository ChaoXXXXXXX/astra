from app import login


def test_login_normalizes_username():
    assert login(" Alice ") == "alice"
