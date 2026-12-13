import StaffScreeningList from "../features/screenings/components/StaffScreeningList.jsx";
export default function ScreeningsPage() {
  return (
    <>
      <p className="eyebrow">Your workspace</p>
      <h1 id="page-title">Screenings</h1>
      <p className="intro">Build the programme. Run the day.</p>
      <StaffScreeningList />
    </>
  );
}
